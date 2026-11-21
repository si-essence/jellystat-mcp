import { readFileSync } from "node:fs";
import { z } from "zod";
import { brandBaseUrl, brandSecret, type BaseUrl, type Secret } from "./brand.js";
import { CONNECTOR_NAME, CONNECTOR_VERSION } from "./constants.js";
import { ConnectorError } from "./errors.js";
import { MIN_CONFIG_SECRET } from "./redact.js";
import { fixedError } from "./zod-messages.js";

const invalid = fixedError("invalid");

const secretField = z
  .string({ error: invalid })
  .min(MIN_CONFIG_SECRET, { error: invalid })
  .max(4096, { error: invalid });

const EnvSchema = z.object({
  JELLYSTAT_URL: z.url({ error: invalid }),
  JELLYSTAT_API_KEY: secretField.optional(),
  JELLYSTAT_ALLOW_WRITES: z.string({ error: invalid }).optional(),
  JELLYSTAT_PER_MINUTE: z
    .string({ error: invalid })
    .regex(/^[0-9]+$/, { error: invalid })
    .optional(),
  JELLYSTAT_TIMEOUT_MS: z
    .string({ error: invalid })
    .regex(/^[0-9]+$/, { error: invalid })
    .optional(),
  JELLYSTAT_CONTACT: z
    .string({ error: invalid })
    .trim()
    .min(1, { error: invalid })
    .max(120, { error: invalid })
    .optional(),
  MCP_TRANSPORT: z.enum(["stdio", "http"], { error: invalid }).optional(),
  PORT: z
    .string({ error: invalid })
    .regex(/^[0-9]+$/, { error: invalid })
    .optional(),
  JELLYSTAT_CACHE_TTL_SEC: z
    .string({ error: invalid })
    .regex(/^[0-9]+$/, { error: invalid })
    .optional(),
});

export interface Config {
  secret: Secret;
  extraSecrets: readonly string[];
  baseUrl: BaseUrl;
  /** Raw API key. Sent as the x-api-token header, never as a query parameter. */
  authorization: string;
  allowWrites: boolean;
  perMinute: number;
  timeoutMs: number;
  contact: string;
  transport: "stdio" | "http";
  port: number;
  cacheTtlSec: number;
  userAgent: string;
}

function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

function blank(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function read(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return blank(env[name]);
}

function issueSummary(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path =
        issue.path.length === 0 ? "(root)" : issue.path.map((part) => String(part)).join(".");
      return `${path} (${issue.code})`;
    })
    .join("; ");
}

function boundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  field: string,
): number {
  if (raw === undefined) return fallback;
  const parsed = z.number().int().min(min).max(max).safeParse(Number(raw));
  if (!parsed.success) {
    throw new ConnectorError("config", `Invalid environment: ${field} (out_of_range).`);
  }
  return parsed.data;
}

function userAgentFor(contact: string): string {
  const clean = contact
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 120);
  return `${CONNECTOR_NAME}/${CONNECTOR_VERSION} (${clean.length > 0 ? clean : "contact@example.com"})`;
}

function normalizeBaseUrl(value: string): BaseUrl {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConnectorError("config", "Invalid environment: JELLYSTAT_URL (invalid_url).");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConnectorError("config", "Invalid environment: JELLYSTAT_URL (invalid_url).");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConnectorError("config", "Invalid environment: JELLYSTAT_URL (userinfo).");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new ConnectorError("config", "Invalid environment: JELLYSTAT_URL (query_or_hash).");
  }
  const path = url.pathname.replace(/\/+$/, "");
  if (path === "/api" || path.endsWith("/api") || path === "/stats" || path.endsWith("/stats")) {
    throw new ConnectorError(
      "config",
      "Invalid environment: JELLYSTAT_URL (api_prefix). Pass the instance origin, or the JS_BASE_URL prefix. The client adds /api, /stats, /sync, and /backup.",
    );
  }
  const prefix = path === "" ? "" : path;
  return brandBaseUrl(`${url.origin}${prefix}`);
}

function readSecretFile(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const filePath = read(env, name);
  if (filePath === undefined) return undefined;
  try {
    const text = readFileSync(filePath, "utf8").trim();
    return text.length === 0 ? undefined : text;
  } catch {
    throw new ConnectorError("config", `Invalid environment: ${name} (unreadable).`);
  }
}

function readApiKey(env: NodeJS.ProcessEnv): string | undefined {
  return read(env, "JELLYSTAT_API_KEY") ?? readSecretFile(env, "JELLYSTAT_API_KEY_FILE");
}

export function loadConfig(env: NodeJS.ProcessEnv, argv: readonly string[]): Config {
  const urlRaw = read(env, "JELLYSTAT_URL");
  if (urlRaw === undefined) {
    throw new ConnectorError(
      "config",
      "Invalid environment: JELLYSTAT_URL (required). Set it to the Jellystat origin, for example http://127.0.0.1:3000.",
    );
  }
  const apiKey = readApiKey(env);
  if (apiKey === undefined) {
    throw new ConnectorError(
      "config",
      "Invalid environment: JELLYSTAT_API_KEY (required). Sent as the x-api-token header. JELLYSTAT_API_KEY_FILE is accepted instead.",
    );
  }

  const parsed = EnvSchema.safeParse({
    JELLYSTAT_URL: urlRaw,
    JELLYSTAT_API_KEY: apiKey,
    JELLYSTAT_ALLOW_WRITES: read(env, "JELLYSTAT_ALLOW_WRITES"),
    JELLYSTAT_PER_MINUTE: read(env, "JELLYSTAT_PER_MINUTE"),
    JELLYSTAT_TIMEOUT_MS: read(env, "JELLYSTAT_TIMEOUT_MS"),
    JELLYSTAT_CONTACT: read(env, "JELLYSTAT_CONTACT"),
    MCP_TRANSPORT: read(env, "MCP_TRANSPORT"),
    PORT: read(env, "PORT"),
    JELLYSTAT_CACHE_TTL_SEC: read(env, "JELLYSTAT_CACHE_TTL_SEC"),
  });
  if (!parsed.success) {
    throw new ConnectorError("config", `Invalid environment: ${issueSummary(parsed.error)}.`);
  }

  const data = parsed.data;
  const credential = data.JELLYSTAT_API_KEY;
  if (credential === undefined) {
    throw new ConnectorError("config", "Invalid environment: JELLYSTAT_API_KEY (required).");
  }
  if (hasControlChar(credential)) {
    throw new ConnectorError("config", "Invalid environment: JELLYSTAT_API_KEY (control_character).");
  }

  const secret = brandSecret(credential);
  const baseUrl = normalizeBaseUrl(data.JELLYSTAT_URL);
  const contact = data.JELLYSTAT_CONTACT ?? "contact@example.com";
  if (hasControlChar(contact)) {
    throw new ConnectorError("config", "Invalid environment: JELLYSTAT_CONTACT (control_character).");
  }
  const userAgent = userAgentFor(contact);
  if (baseUrl.includes(credential)) {
    throw new ConnectorError("config", "Invalid environment: JELLYSTAT_URL (contains_secret).");
  }
  if (contact.includes(credential) || userAgent.includes(credential)) {
    throw new ConnectorError("config", "Invalid environment: JELLYSTAT_CONTACT (contains_secret).");
  }

  const envTransport = data.MCP_TRANSPORT ?? "stdio";
  const transport = argv.includes("--http") ? "http" : envTransport;
  const allowWrites = data.JELLYSTAT_ALLOW_WRITES === "true";

  return {
    secret,
    extraSecrets: [],
    baseUrl,
    authorization: credential,
    allowWrites,
    perMinute: boundedInt(data.JELLYSTAT_PER_MINUTE, 30, 1, 10_000, "JELLYSTAT_PER_MINUTE"),
    timeoutMs: boundedInt(data.JELLYSTAT_TIMEOUT_MS, 20_000, 100, 120_000, "JELLYSTAT_TIMEOUT_MS"),
    contact,
    transport,
    port: boundedInt(data.PORT, 3000, 1, 65_535, "PORT"),
    cacheTtlSec: boundedInt(data.JELLYSTAT_CACHE_TTL_SEC, 60, 0, 86_400, "JELLYSTAT_CACHE_TTL_SEC"),
    userAgent,
  };
}
