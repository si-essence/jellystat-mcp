import { ConnectorError } from "./errors.js";
import type {
  BackupInput,
  HistoryInput,
  LibraryInput,
  SessionsInput,
  SettingsInput,
  StatsInput,
  SyncInput,
  UsersInput,
} from "./fields.js";
import { definedQuery, fillPath } from "./json.js";
import type { QueryMap, QueryValue } from "./http.js";
import { jsonValueSchema } from "./schemas.js";
import { requireOp, type HttpMethod, type Operation } from "./operations.js";
import { currentSecretScope, type SecretScope } from "./redact.js";
import type { Runtime } from "./runtime.js";
import { sanitizePayload } from "./sanitize.js";
import { withWrite, type WritePlan } from "./write-gate.js";

function asArgs(value: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) out[key] = entry;
  return out;
}

function requirePresent(value: unknown, label: string): unknown {
  if (value === undefined) {
    throw new ConnectorError("input", `${label} is required for this action.`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function pathParamsOf(operation: Operation, args: Record<string, unknown>): Record<string, string> {
  const params: Record<string, string> = {};
  for (const name of operation.pathParams) {
    const value = requirePresent(args[name], name);
    if (typeof value !== "string" || value.length === 0) {
      throw new ConnectorError("input", `${name} is required for this action.`);
    }
    params[name] = value;
  }
  return params;
}

function queryOf(operation: Operation, args: Record<string, unknown>): QueryMap | undefined {
  const record: Record<string, QueryValue | undefined> = {};
  for (const field of operation.fields) {
    if (field.in !== "query") continue;
    const value = args[field.name];
    if (field.required) requirePresent(value, field.name);
    if (value === undefined) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      record[field.name] = value;
      continue;
    }
    throw new ConnectorError("input", `${field.name} must be a string, number, or boolean.`);
  }
  return definedQuery(record);
}

function bodyValue(fieldName: string, fieldType: string, value: unknown): unknown {
  if (fieldType === "string[]") {
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
      throw new ConnectorError("input", `${fieldName} must be a list of strings.`);
    }
    return value;
  }
  if (fieldType === "idList") {
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      !value.every((item) => typeof item === "string" || typeof item === "number")
    ) {
      throw new ConnectorError("input", `${fieldName} must be a list of ids.`);
    }
    return value;
  }
  if (fieldType === "stringOrList") {
    if (typeof value === "string") return value;
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value;
    throw new ConnectorError("input", `${fieldName} must be a string or a list of strings.`);
  }
  if (fieldType === "integer" && typeof value !== "number") {
    throw new ConnectorError("input", `${fieldName} must be an integer.`);
  }
  if (fieldType === "boolean" && typeof value !== "boolean") {
    throw new ConnectorError("input", `${fieldName} must be a boolean.`);
  }
  if (fieldType === "string" && typeof value !== "string") {
    throw new ConnectorError("input", `${fieldName} must be a string.`);
  }
  return value;
}

function bodyOf(operation: Operation, args: Record<string, unknown>): unknown {
  if (operation.bodyFields.length === 0) return undefined;
  const body: Record<string, unknown> = {};
  for (const field of operation.bodyFields) {
    const value = args[field.name];
    if (field.required) requirePresent(value, field.name);
    if (value === undefined) continue;
    body[field.name] = bodyValue(field.name, field.type, value);
  }
  if (
    (operation.operationId === "setConfig" || operation.operationId === "configSetup") &&
    body["JF_HOST"] === undefined &&
    body["JF_API_KEY"] === undefined
  ) {
    throw new ConnectorError("input", "JF_HOST or JF_API_KEY is required for this action.");
  }
  return Object.keys(body).length === 0 ? undefined : body;
}

function planFor(
  operation: Operation,
  path: string,
  body: unknown,
  query: QueryMap | undefined,
): WritePlan {
  if (operation.method === "HEAD") {
    throw new ConnectorError("config", "Write plan cannot use HEAD.");
  }
  return {
    method: operation.method,
    path,
    query,
    body,
    headers: undefined,
    summary: operation.summary,
    warnings: operation.warnings,
  };
}

async function send(
  runtime: Runtime,
  method: HttpMethod,
  path: string,
  query: QueryMap | undefined,
  body: unknown,
  write: boolean,
): Promise<unknown> {
  if (method === "GET") {
    return runtime.client.getJson(
      { path, query, ttlSec: write ? 0 : runtime.cacheTtlSec },
      jsonValueSchema,
    );
  }
  const request = { path, query, body, headers: undefined };
  if (method === "POST") return runtime.client.postJson(request, jsonValueSchema);
  if (method === "PUT") return runtime.client.putJson(request, jsonValueSchema);
  if (method === "PATCH") return runtime.client.patchJson(request, jsonValueSchema);
  return runtime.client.deleteJson(request, jsonValueSchema);
}

function present(payload: unknown, scope: SecretScope): Record<string, unknown> {
  return sanitizePayload(payload, scope);
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^[0-9]+$/.test(value)) return Number(value);
  return undefined;
}

function annotatePage(operation: Operation, payload: Record<string, unknown>): Record<string, unknown> {
  if (operation.pageOn !== "page") return payload;
  const current = toNumber(payload["current_page"]);
  const pages = toNumber(payload["pages"]);
  if (current === undefined || pages === undefined) return payload;
  payload["next_page"] = current < pages ? current + 1 : null;
  return payload;
}

function pullNewKey(result: unknown): string | undefined {
  const items = listedItems(result);
  if (items === undefined || items.length === 0) return undefined;
  const last: unknown = items[items.length - 1];
  if (!isRecord(last)) return undefined;
  const key = last["key"];
  return typeof key === "string" && key.length > 0 ? key : undefined;
}

function listedItems(result: unknown): unknown[] | undefined {
  const source: unknown = Array.isArray(result)
    ? result
    : isRecord(result)
      ? result["items"]
      : undefined;
  if (!Array.isArray(source)) return undefined;
  const copy: unknown[] = [];
  for (const item of source) copy.push(item);
  return copy;
}

export async function dispatch(
  runtime: Runtime,
  tool: string,
  args: object,
): Promise<Record<string, unknown>> {
  return dispatchRecord(runtime, tool, asArgs(args));
}

async function dispatchRecord(
  runtime: Runtime,
  tool: string,
  record: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const action = record["action"];
  if (typeof action !== "string") {
    throw new ConnectorError("input", "action is required.");
  }
  const operation = requireOp(tool, action);
  const path = fillPath(operation.path, pathParamsOf(operation, record));
  const query = queryOf(operation, record);
  const body = bodyOf(operation, record);
  const scope = currentSecretScope(runtime.scope);
  if (operation.write) {
    const plan = planFor(operation, path, body, query);
    const confirm = record["confirm"];
    if (confirm !== undefined && typeof confirm !== "boolean") {
      throw new ConnectorError("input", "confirm must be a boolean.");
    }
    return withWrite(runtime, confirm, plan, async () => {
      const result = await send(runtime, operation.method, plan.path, query, body, true);
      const revealed = operation.reveal ? pullNewKey(result) : undefined;
      const shown = annotatePage(operation, present(result, scope));
      if (revealed !== undefined) {
        shown["__reveal"] = true;
        shown["secret"] = revealed;
      }
      return shown;
    });
  }
  const result = await send(runtime, operation.method, path, query, body, false);
  return annotatePage(operation, present(result, scope));
}

export async function handleLibrary(
  runtime: Runtime,
  args: LibraryInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "jellystat_library", args);
}

export async function handleUsers(
  runtime: Runtime,
  args: UsersInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "jellystat_users", args);
}

export async function handleHistory(
  runtime: Runtime,
  args: HistoryInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "jellystat_history", args);
}

export async function handleStats(
  runtime: Runtime,
  args: StatsInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "jellystat_stats", args);
}

export async function handleSessions(
  runtime: Runtime,
  args: SessionsInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "jellystat_sessions", args);
}

export async function handleSettings(
  runtime: Runtime,
  args: SettingsInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "jellystat_settings", args);
}

export async function handleSync(
  runtime: Runtime,
  args: SyncInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "jellystat_sync", args);
}

export async function handleBackup(
  runtime: Runtime,
  args: BackupInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "jellystat_backup", args);
}
