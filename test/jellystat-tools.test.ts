import { describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { fillPath } from "../src/json.js";
import { OPERATIONS, type Operation } from "../src/operations.js";
import { REDACTED } from "../src/redact.js";
import { WRITES_DISABLED } from "../src/write-gate.js";
import { API_TOKEN, jsonFetch, jsonResponse, runtimeFor, tokenHeader } from "./harness.js";
import { connectServer } from "./mcp.js";
import { readToolText } from "./result.js";

const TOOL_NAMES = [
  "jellystat_backup",
  "jellystat_history",
  "jellystat_library",
  "jellystat_sessions",
  "jellystat_settings",
  "jellystat_stats",
  "jellystat_sync",
  "jellystat_users",
];
const WRITE_TOOLS = new Set(
  OPERATIONS.filter((operation) => operation.write).map((operation) => operation.tool),
);
const WRITES = OPERATIONS.filter((operation) => operation.write);
const OTHER_KEY = "other_api_key_value_0099";
const NEW_KEY = "new_api_key_value_00099";
const JF_KEY = "jf_api_key_value_00099";

function sampleString(name: string): string {
  if (name === "key") return OTHER_KEY;
  if (name === "JF_API_KEY" || name === "apikey") return JF_KEY;
  if (name === "filename") return "backup-2026.json";
  if (name === "url" || name === "JF_HOST" || name === "ExternalUrl") return "http://127.0.0.1:18096";
  if (name === "password" || name === "current_password" || name === "new_password") {
    return "password-value-0099";
  }
  if (name === "ipAddress") return "203.0.113.10";
  if (name === "filters") return '[{"field":"UserName","value":"ada"}]';
  return "item-1";
}

function requiredArgs(operation: Operation): Record<string, unknown> {
  const args: Record<string, unknown> = { action: operation.action };
  for (const field of [...operation.fields, ...operation.bodyFields, ...operation.headerFields]) {
    if (!field.required) continue;
    if (field.type === "integer") args[field.name] = 7;
    else if (field.type === "boolean") args[field.name] = true;
    else if (field.type === "string[]") args[field.name] = ["lib-1"];
    else if (field.type === "idList") args[field.name] = [1, 2];
    else if (field.type === "stringOrList") args[field.name] = "item-1";
    else args[field.name] = sampleString(field.name);
  }
  if (operation.operationId === "setConfig" || operation.operationId === "configSetup") {
    args["JF_HOST"] = "http://127.0.0.1:18096";
  }
  return args;
}

function pathParamsOf(operation: Operation, args: Record<string, unknown>): Record<string, string> {
  const params: Record<string, string> = {};
  for (const name of operation.pathParams) {
    params[name] = String(args[name]);
  }
  return params;
}

async function withClient(
  fetchImpl: typeof fetch,
  extra: NodeJS.ProcessEnv,
  run: (client: Client) => Promise<void>,
): Promise<void> {
  const runtime = runtimeFor(fetchImpl, extra);
  const connected = await connectServer(runtime);
  try {
    await run(connected.client);
  } finally {
    await connected.close();
  }
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean; json: Record<string, unknown> | null }> {
  const result = readToolText(await client.callTool({ name, arguments: args }));
  expect(result.text).not.toContain(API_TOKEN);
  expect(result.text).not.toContain(encodeURIComponent(API_TOKEN));
  if (result.isError) return { ...result, json: null };
  return { ...result, json: JSON.parse(result.text) as Record<string, unknown> };
}

describe("jellystat tools", () => {
  it("publishes every tool with confirm only on writes", async () => {
    const { fetchImpl } = jsonFetch(() => jsonResponse({}));
    await withClient(fetchImpl, {}, async (client) => {
      const listed = await client.listTools();
      const names = listed.tools.map((tool) => tool.name).sort();
      expect(names).toEqual(TOOL_NAMES);
      for (const tool of listed.tools) {
        expect((tool.description ?? "").trim().length).toBeGreaterThan(40);
        const schema = JSON.stringify(tool.inputSchema);
        expect(schema).toContain("action");
        if (WRITE_TOOLS.has(tool.name)) expect(schema).toContain("confirm");
        else expect(schema).not.toContain("confirm");
      }
    });
  });

  it("sends x-api-token on reads and forwards history page query", async () => {
    const { fetchImpl, calls } = jsonFetch((captured) => {
      expect(captured.apiToken).toBe(tokenHeader());
      expect(captured.url).not.toContain(API_TOKEN);
      expect(captured.redirect).toBe("manual");
      if (captured.url.includes("/api/getHistory")) {
        return jsonResponse({
          current_page: "1",
          pages: 3,
          size: "2",
          results: [{ NowPlayingItemName: "Arrival" }],
        });
      }
      return jsonResponse({ JF_HOST: "http://127.0.0.1:18096", APP_USER: "ada" });
    });
    await withClient(fetchImpl, {}, async (client) => {
      const config = await call(client, "jellystat_settings", { action: "config" });
      expect(config.isError).toBe(false);
      expect(config.json).toMatchObject({ APP_USER: "ada" });
      const history = await call(client, "jellystat_history", {
        action: "list",
        page: 1,
        size: 2,
        sort: "ActivityDateInserted",
        search: "arrival",
      });
      expect(history.isError).toBe(false);
      expect(history.json).toMatchObject({
        current_page: "1",
        pages: 3,
        next_page: 2,
        results: [{ NowPlayingItemName: "Arrival" }],
      });
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toContain("/api/getconfig");
    expect(calls[1]?.url).toContain("page=1");
    expect(calls[1]?.url).toContain("size=2");
    expect(calls[1]?.url).toContain("search=arrival");
  });

  it("omits next_page advancement on the last page", async () => {
    const { fetchImpl } = jsonFetch(() =>
      jsonResponse({ current_page: 2, pages: 2, size: 50, results: [] }),
    );
    await withClient(fetchImpl, {}, async (client) => {
      const history = await call(client, "jellystat_history", { action: "list", page: 2 });
      expect(history.json).toMatchObject({ next_page: null, pages: 2 });
    });
  });

  it("runs the full write gate matrix with zero HTTP on previews", async () => {
    for (const operation of WRITES) {
      const args = requiredArgs(operation);
      const cases: { env: string | undefined; confirm: unknown; expectWrite: boolean }[] = [
        { env: undefined, confirm: undefined, expectWrite: false },
        { env: undefined, confirm: false, expectWrite: false },
        { env: undefined, confirm: true, expectWrite: false },
        { env: "true", confirm: undefined, expectWrite: false },
        { env: "true", confirm: false, expectWrite: false },
        { env: "true", confirm: true, expectWrite: true },
        { env: "TRUE", confirm: true, expectWrite: false },
        { env: "1", confirm: true, expectWrite: false },
      ];
      for (const item of cases) {
        const extra: NodeJS.ProcessEnv = {};
        if (item.env === undefined) extra["JELLYSTAT_ALLOW_WRITES"] = "";
        else extra["JELLYSTAT_ALLOW_WRITES"] = item.env;
        const { fetchImpl, calls } = jsonFetch(() => jsonResponse("ok"));
        await withClient(fetchImpl, extra, async (client) => {
          const payload = { ...args };
          if (item.confirm !== undefined) payload["confirm"] = item.confirm;
          const result = await call(client, operation.tool, payload);
          expect(result.isError, `${operation.routeId} ${item.env} ${String(item.confirm)}`).toBe(
            false,
          );
          if (item.expectWrite) {
            expect(result.json).toMatchObject({ executed: true, dry_run: false, blocked: false });
            expect(calls).toHaveLength(1);
            expect(calls[0]?.method).toBe(operation.method);
            const filled = fillPath(operation.path, pathParamsOf(operation, args));
            expect(calls[0]?.url).toContain(`/${filled}`);
            expect(calls[0]?.apiToken).toBe(tokenHeader());
          } else {
            expect(result.json).toMatchObject({ executed: false, dry_run: true });
            expect(calls).toHaveLength(0);
            if (item.confirm === true && item.env !== "true") {
              expect(result.json).toMatchObject({ blocked: true, reason: WRITES_DISABLED });
            }
          }
        });
      }
    }
  });

  it("rejects unknown fields, wrong actions, and string confirm before HTTP", async () => {
    const { fetchImpl, calls } = jsonFetch(() => jsonResponse({}));
    await withClient(fetchImpl, { JELLYSTAT_ALLOW_WRITES: "true" }, async (client) => {
      const unknown = await call(client, "jellystat_library", {
        action: "list",
        madeUp: true,
      });
      expect(unknown.isError).toBe(true);
      expect(unknown.text).toContain("madeUp");
      const foreign = await call(client, "jellystat_library", {
        action: "list",
        libraryid: "lib-1",
      });
      expect(foreign.isError).toBe(true);
      expect(foreign.text).toContain("libraryid");
      const wrong = await call(client, "jellystat_stats", { action: "rebuild" });
      expect(wrong.isError).toBe(true);
      const missing = await call(client, "jellystat_library", { action: "get" });
      expect(missing.isError).toBe(true);
      expect(missing.text).toContain("libraryid");
      const stringConfirm = await call(client, "jellystat_sync", {
        action: "begin",
        confirm: "true",
      });
      expect(stringConfirm.isError).toBe(true);
      expect(stringConfirm.text).toContain("confirm");
    });
    expect(calls).toHaveLength(0);
  });

  it("redacts keys in previews and reveals a newly created key once", async () => {
    const previewFetch = jsonFetch(() => jsonResponse({}));
    await withClient(previewFetch.fetchImpl, { JELLYSTAT_ALLOW_WRITES: "" }, async (client) => {
      const preview = await call(client, "jellystat_settings", {
        action: "delete_key",
        key: OTHER_KEY,
      });
      expect(preview.json).toMatchObject({ executed: false, dry_run: true });
      expect(preview.text).not.toContain(OTHER_KEY);
      expect(preview.text).not.toContain(API_TOKEN);
      const body = preview.json?.["body"] as { key?: string };
      expect(body.key).toBe(REDACTED);
    });
    expect(previewFetch.calls).toHaveLength(0);

    const { fetchImpl, calls } = jsonFetch(() =>
      jsonResponse([
        { name: "old", key: OTHER_KEY },
        { name: "mcp", key: NEW_KEY },
      ]),
    );
    await withClient(fetchImpl, { JELLYSTAT_ALLOW_WRITES: "true" }, async (client) => {
      const created = await call(client, "jellystat_settings", {
        action: "create_key",
        name: "mcp",
        confirm: true,
      });
      expect(created.isError).toBe(false);
      expect(created.json).toMatchObject({ executed: true });
      expect(created.text).toContain(NEW_KEY);
      expect(created.text).not.toContain(OTHER_KEY);
      const result = created.json?.["result"] as { items?: { key: string }[]; secret?: string };
      expect(result.secret).toBe(NEW_KEY);
      expect(result.items?.[0]?.key).toBe(REDACTED);
      expect(result.items?.[1]?.key).toBe(REDACTED);
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body).toEqual({ name: "mcp" });
  });

  it("surfaces 400, 401, 403, 404, 422, and 429 without the token", async () => {
    const cases: { status: number; code: string }[] = [
      { status: 400, code: "input" },
      { status: 401, code: "unauthorized" },
      { status: 403, code: "forbidden" },
      { status: 404, code: "not-found" },
      { status: 422, code: "input" },
      { status: 429, code: "rate-limit" },
    ];
    for (const item of cases) {
      const { fetchImpl, calls } = jsonFetch(() =>
        jsonResponse(
          { error: "Simulated", message: `SIMULATED ${API_TOKEN}` },
          item.status,
          item.status === 429 ? { "retry-after": "9" } : undefined,
        ),
      );
      await withClient(fetchImpl, {}, async (client) => {
        const result = await call(client, "jellystat_settings", { action: "config" });
        expect(result.isError).toBe(true);
        expect(result.text.startsWith(`[${item.code}]`)).toBe(true);
        expect(result.text).toContain(`HTTP ${item.status}`);
        expect(result.text).not.toContain(API_TOKEN);
        if (item.status === 429) expect(result.text).toContain("retry after 9s");
      });
      expect(calls).toHaveLength(1);
    }
  });
});
