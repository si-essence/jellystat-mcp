#!/usr/bin/env node
/**
 * Live check against a loopback Jellystat. Spawns dist/index.js over stdio.
 * Reads JELLYSTAT_API_KEY or JELLYSTAT_API_KEY_FILE. Unsets DATABASE_URL.
 * Does not print secrets. 422 and 429 are not produced by Jellystat 1.1.12;
 * those codes are covered by unit tests and are reported here as not live.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

delete process.env["DATABASE_URL"];

const root = fileURLToPath(new URL("..", import.meta.url));
const baseUrl = process.env["JELLYSTAT_URL"] ?? "";
const tokenFile = process.env["JELLYSTAT_API_KEY_FILE"] ?? "";
const FAKE_KEY = "preview_only_key_value_99";

function readToken() {
  const fromEnv = process.env["JELLYSTAT_API_KEY"] ?? "";
  if (fromEnv.trim().length > 0) return fromEnv.trim();
  if (tokenFile.length === 0) return "";
  try {
    return readFileSync(tokenFile, "utf8").trim();
  } catch {
    return "";
  }
}

const token = readToken();
/** @type {string[]} */
const secrets = [token, FAKE_KEY, "jsapp_throwaway_local", "jsadmin_throwaway_local", "jf_standin_token_local_99"].filter(
  (value) => value.length >= 8,
);

/** @type {string[]} */
const stderrChunks = [];

/**
 * @param {string} text
 */
function redact(text) {
  let out = String(text);
  for (const secret of secrets) {
    out = out.split(secret).join("[redacted]");
    out = out.split(encodeURIComponent(secret)).join("[redacted]");
  }
  out = out.replace(/(x-api-token:\s*)\S+/gi, "$1[redacted]");
  out = out.replace(/(authorization:\s*)\S+/gi, "$1[redacted]");
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[redacted]");
  return out;
}

/**
 * @param {string} text
 */
function clip(text) {
  let shortened = redact(text).replace(/\s+/g, " ").trim();
  if (shortened.length > 240) shortened = `${shortened.slice(0, 237)}...`;
  return shortened;
}

const writeLine = console.log.bind(console);
console.log = (line) => writeLine(redact(String(line)));
console.error = (line) => writeLine(redact(String(line)));

let failed = 0;
let passed = 0;
/** @type {string[]} */
const rows = [];
/** @type {number[]} */
const realStatuses = [];

/**
 * @param {string} name
 * @param {boolean} ok
 * @param {string} detail
 */
function record(name, ok, detail) {
  if (ok) passed += 1;
  else failed += 1;
  rows.push(`${ok ? "PASS" : "FAIL"}  ${name}  ${clip(detail)}`);
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {string} text
 */
function assertNoSecret(text) {
  for (const secret of secrets) {
    if (secret.length >= 8 && text.includes(secret)) {
      throw new Error("secret leaked into tool output");
    }
  }
}

/**
 * @param {string} path
 * @param {{ method?: string, json?: unknown, auth?: string | false }} [init]
 */
async function raw(path, init) {
  const headers = new Headers();
  if (init?.auth === false) {
    // no credentials
  } else if (typeof init?.auth === "string") {
    headers.set("x-api-token", init.auth);
  } else if (token.length > 0) {
    headers.set("x-api-token", token);
  }
  if (init?.json !== undefined) headers.set("content-type", "application/json");
  const response = await fetch(`${baseUrl}${path}`, {
    method: init?.method ?? "GET",
    headers,
    body: init?.json === undefined ? undefined : JSON.stringify(init.json),
    redirect: "manual",
  });
  realStatuses.push(response.status);
  await response.arrayBuffer();
  return response.status;
}

/**
 * @param {Client} client
 * @param {string} name
 * @param {Record<string, unknown>} args
 */
async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content;
  const block = Array.isArray(content) ? content[0] : undefined;
  const text = block && typeof block === "object" && "text" in block ? String(block.text) : "";
  assertNoSecret(text);
  const isError = result.isError === true;
  /** @type {Record<string, unknown> | null} */
  let json = null;
  if (!isError && text.length > 0) json = JSON.parse(text);
  return { text, isError, json };
}

/**
 * @param {boolean} allowWrites
 */
async function connect(allowWrites) {
  const env = { ...process.env };
  delete env["DATABASE_URL"];
  delete env["JELLYSTAT_API_KEY"];
  env["JELLYSTAT_URL"] = baseUrl;
  env["JELLYSTAT_ALLOW_WRITES"] = allowWrites ? "true" : "false";
  env["JELLYSTAT_CACHE_TTL_SEC"] = "0";
  env["JELLYSTAT_PER_MINUTE"] = "600";
  env["JELLYSTAT_TIMEOUT_MS"] = "20000";
  if (tokenFile.length > 0) env["JELLYSTAT_API_KEY_FILE"] = tokenFile;
  else env["JELLYSTAT_API_KEY"] = token;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(root, "dist/index.js")],
    cwd: root,
    env,
    stderr: "pipe",
  });
  const stderr = transport.stderr;
  if (stderr && typeof stderr === "object" && "on" in stderr) {
    stderr.on("data", (chunk) => {
      stderrChunks.push(String(chunk));
    });
  }
  const client = new Client({ name: "jellystat-live-check", version: "0" });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await client.close();
      await transport.close();
    },
  };
}

function finish(code) {
  for (const row of rows) console.log(row);
  const unique = [...new Set(realStatuses)].sort((left, right) => left - right);
  console.log(`STATUSES ${unique.join(",")}`);
  console.log("SIMULATED_ONLY 422,429 (unit tests; Jellystat 1.1.12 does not return them)");
  console.log(`LIVE ${passed} passed, ${failed} failed`);
  if (stderrChunks.length > 0) {
    console.log(`STDERR ${clip(stderrChunks.join(" "))}`);
  }
  process.exit(code);
}

async function main() {
  if (baseUrl.length === 0 || !baseUrl.includes("127.0.0.1")) {
    record("url", false, "JELLYSTAT_URL must be a loopback origin");
    finish(1);
    return;
  }
  if (token.length < 8) {
    record("token", false, "JELLYSTAT_API_KEY or JELLYSTAT_API_KEY_FILE is missing");
    finish(1);
    return;
  }

  let session;
  try {
    session = await connect(false);
  } catch (error) {
    record("connect", false, error instanceof Error ? error.message : "connect failed");
    finish(1);
    return;
  }

  try {
    const listed = await session.client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    record(
      "tools",
      names.join(",") ===
        "jellystat_backup,jellystat_history,jellystat_library,jellystat_sessions,jellystat_settings,jellystat_stats,jellystat_sync,jellystat_users",
      names.join(","),
    );

    const config = await call(session.client, "jellystat_settings", { action: "config" });
    record(
      "config",
      !config.isError && isRecord(config.json) && typeof config.json["JF_HOST"] === "string",
      config.text,
    );
    const configured = await call(session.client, "jellystat_settings", { action: "configured" });
    record(
      "configured",
      !configured.isError &&
        isRecord(configured.json) &&
        configured.json["version"] === "1.1.12",
      configured.text,
    );
    const libraries = await call(session.client, "jellystat_library", { action: "list" });
    record(
      "libraries",
      !libraries.isError &&
        isRecord(libraries.json) &&
        Array.isArray(libraries.json["items"]),
      libraries.text,
    );
    const history = await call(session.client, "jellystat_history", {
      action: "list",
      page: 1,
      size: 2,
    });
    record(
      "history-page",
      !history.isError &&
        isRecord(history.json) &&
        "current_page" in history.json &&
        "pages" in history.json &&
        "results" in history.json &&
        "next_page" in history.json,
      history.text,
    );
    const overview = await call(session.client, "jellystat_library", { action: "overview" });
    record(
      "overview",
      !overview.isError && isRecord(overview.json) && Array.isArray(overview.json["items"]),
      overview.text,
    );
    const views = await call(session.client, "jellystat_stats", { action: "views_by_hour", days: 7 });
    record(
      "views-by-hour",
      !views.isError && isRecord(views.json) && "stats" in views.json,
      views.text,
    );
    const sessions = await call(session.client, "jellystat_sessions", { action: "now_playing" });
    record(
      "sessions",
      !sessions.isError && isRecord(sessions.json) && Array.isArray(sessions.json["items"]),
      sessions.text,
    );
    const tasks = await call(session.client, "jellystat_settings", { action: "tasks" });
    record(
      "tasks",
      !tasks.isError && isRecord(tasks.json) && "JellyfinSync" in tasks.json,
      tasks.text,
    );
    const monitor = await call(session.client, "jellystat_settings", { action: "activity_monitor" });
    record(
      "activity-monitor",
      !monitor.isError &&
        isRecord(monitor.json) &&
        typeof monitor.json["activeSessionsInterval"] === "number",
      monitor.text,
    );
    const keys = await call(session.client, "jellystat_settings", { action: "keys" });
    const keyItems =
      isRecord(keys.json) && Array.isArray(keys.json["items"]) ? keys.json["items"] : [];
    const keyRedacted =
      keyItems.length > 0 &&
      keyItems.every((item) => isRecord(item) && item["key"] === "[redacted]");
    record("keys-redacted", !keys.isError && keyRedacted && !keys.text.includes(token), keys.text);
    const logs = await call(session.client, "jellystat_settings", { action: "logs" });
    record(
      "logs",
      !logs.isError && isRecord(logs.json) && Array.isArray(logs.json["items"]),
      logs.text,
    );
    const files = await call(session.client, "jellystat_backup", { action: "files" });
    record(
      "backup-files",
      !files.isError && isRecord(files.json) && Array.isArray(files.json["items"]),
      files.text,
    );
    const updates = await call(session.client, "jellystat_settings", { action: "updates" });
    record(
      "updates",
      !updates.isError && isRecord(updates.json) && updates.json["current_version"] === "1.1.12",
      updates.text,
    );

    const preview = await call(session.client, "jellystat_sync", { action: "begin" });
    record(
      "sync-preview",
      !preview.isError &&
        isRecord(preview.json) &&
        preview.json["executed"] === false &&
        preview.json["dry_run"] === true &&
        preview.json["method"] === "GET",
      preview.text,
    );
    const keyPreview = await call(session.client, "jellystat_settings", {
      action: "delete_key",
      key: FAKE_KEY,
      confirm: true,
    });
    record(
      "delete-key-blocked",
      !keyPreview.isError &&
        isRecord(keyPreview.json) &&
        keyPreview.json["blocked"] === true &&
        !keyPreview.text.includes(FAKE_KEY),
      keyPreview.text,
    );
  } catch (error) {
    record("reads", false, error instanceof Error ? error.message : "read failed");
  } finally {
    await session.close();
  }

  let writer;
  try {
    writer = await connect(true);
    const monitor = await call(writer.client, "jellystat_settings", { action: "activity_monitor" });
    const active =
      isRecord(monitor.json) && typeof monitor.json["activeSessionsInterval"] === "number"
        ? monitor.json["activeSessionsInterval"]
        : 1000;
    const idle =
      isRecord(monitor.json) && typeof monitor.json["idleInterval"] === "number"
        ? monitor.json["idleInterval"]
        : 5000;
    const skipped = await call(writer.client, "jellystat_settings", {
      action: "set_activity_monitor",
      activeSessionsInterval: active,
      idleInterval: idle,
    });
    record(
      "write-without-confirm",
      !skipped.isError &&
        isRecord(skipped.json) &&
        skipped.json["executed"] === false &&
        skipped.json["dry_run"] === true,
      skipped.text,
    );
    const written = await call(writer.client, "jellystat_settings", {
      action: "set_activity_monitor",
      activeSessionsInterval: active,
      idleInterval: idle,
      confirm: true,
    });
    record(
      "write-confirmed",
      !written.isError &&
        isRecord(written.json) &&
        written.json["executed"] === true &&
        written.json["dry_run"] === false,
      written.text,
    );
  } catch (error) {
    record("writes", false, error instanceof Error ? error.message : "write failed");
  } finally {
    if (writer !== undefined) await writer.close();
  }

  try {
    const unauth = await raw("/api/getLibraries", { auth: false });
    record("http-401", unauth === 401, String(unauth));
    const forbidden = await raw("/api/getLibraries", { auth: "not-a-real-jellystat-key" });
    record("http-403", forbidden === 403, String(forbidden));
    const missing = await raw("/api/does-not-exist");
    record("http-404", missing === 404, String(missing));
    const bad = await raw("/api/getLibrary", { method: "POST", json: {} });
    record("http-400", bad === 400, String(bad));
    const history = await raw("/api/getHistory?page=1&size=1");
    record("http-200-history", history === 200, String(history));
  } catch (error) {
    record("http", false, error instanceof Error ? error.message : "http failed");
  }

  finish(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  record("main", false, error instanceof Error ? error.message : "failed");
  finish(1);
});
