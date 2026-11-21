import { z, type core, type ZodType } from "zod";
import { confirmField } from "./confirm.js";
import { operationsForTool, type FieldSchema } from "./operations.js";
import { fixedError } from "./zod-messages.js";

export { confirmField };

const actionError = fixedError("action must be a published Jellystat operation for this tool");
const stringError = fixedError("must be 1 to 2000 characters without control characters");
const intError = fixedError("must be an integer from 0 to 1000000000");
const listError = fixedError("must be a list of 1 to 500 strings");
const idListError = fixedError("must be a list of 1 to 500 ids");

function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

export function actionField(actions: [string, ...string[]]): z.ZodType<string> {
  return z.enum(actions, { error: actionError }).describe("Jellystat operation to call.");
}

const textField = z
  .string()
  .trim()
  .min(1, { error: stringError })
  .max(2000, { error: stringError })
  .refine((value) => !hasControlChar(value), { error: stringError });

const integerField = z
  .number()
  .int()
  .min(0, { error: intError })
  .max(1_000_000_000, { error: intError });

const stringListField = z
  .array(textField, { error: listError })
  .min(1, { error: listError })
  .max(500, { error: listError });

const idListField = z
  .array(z.union([textField, z.number().int()]), { error: idListError })
  .min(1, { error: idListError })
  .max(500, { error: idListError });

const stringOrListField = z.union([textField, stringListField]);

function zodFor(field: FieldSchema): ZodType {
  switch (field.type) {
    case "integer":
      return integerField;
    case "boolean":
      return z.boolean();
    case "string[]":
      return stringListField;
    case "idList":
      return idListField;
    case "stringOrList":
      return stringOrListField;
    default:
      return textField;
  }
}

function inputKeysFor(tool: string, action: string): ReadonlySet<string> | undefined {
  const operation = operationsForTool(tool).find((item) => item.action === action);
  if (operation === undefined) return undefined;
  const keys = new Set<string>(["action"]);
  for (const field of operation.fields) keys.add(field.name);
  for (const field of operation.bodyFields) keys.add(field.name);
  for (const field of operation.headerFields) keys.add(field.name);
  if (operation.write) keys.add("confirm");
  return keys;
}

function rejectForeignFields(tool: string) {
  return (value: Record<string, unknown>, ctx: core.$RefinementCtx): void => {
    const action = value["action"];
    if (typeof action !== "string") return;
    const allowed = inputKeysFor(tool, action);
    if (allowed === undefined) return;
    for (const key of Object.keys(value)) {
      if (allowed.has(key)) continue;
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: `${key} is not valid for ${action}`,
      });
    }
  };
}

export function toolInput(tool: string): z.ZodObject<Record<string, ZodType>> {
  const operations = operationsForTool(tool);
  const actions = operations.map((operation) => operation.action);
  if (actions.length === 0) {
    throw new Error(`No operations for ${tool}`);
  }
  const shape: Record<string, ZodType> = {
    action: actionField(actions as [string, ...string[]]),
  };
  const seen = new Set<string>();
  for (const operation of operations) {
    for (const field of [...operation.fields, ...operation.bodyFields, ...operation.headerFields]) {
      if (seen.has(field.name)) continue;
      seen.add(field.name);
      shape[field.name] = zodFor(field).optional().describe(field.name);
    }
  }
  if (operations.some((operation) => operation.write)) {
    shape["confirm"] = confirmField;
  }
  return z.object(shape).strict().superRefine(rejectForeignFields(tool));
}

export const libraryInput = toolInput("jellystat_library");
export const usersInput = toolInput("jellystat_users");
export const historyInput = toolInput("jellystat_history");
export const statsInput = toolInput("jellystat_stats");
export const sessionsInput = toolInput("jellystat_sessions");
export const settingsInput = toolInput("jellystat_settings");
export const syncInput = toolInput("jellystat_sync");
export const backupInput = toolInput("jellystat_backup");

export type LibraryInput = z.infer<typeof libraryInput>;
export type UsersInput = z.infer<typeof usersInput>;
export type HistoryInput = z.infer<typeof historyInput>;
export type StatsInput = z.infer<typeof statsInput>;
export type SessionsInput = z.infer<typeof sessionsInput>;
export type SettingsInput = z.infer<typeof settingsInput>;
export type SyncInput = z.infer<typeof syncInput>;
export type BackupInput = z.infer<typeof backupInput>;
