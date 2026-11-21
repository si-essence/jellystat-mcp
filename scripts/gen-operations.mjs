#!/usr/bin/env node
/**
 * Generate jellystat.routes.json and src/operations.ts from spec/api-inventory.json.
 * The inventory is a hand-written list of CyferShepard/Jellystat 1.1.12 routes.
 * Facts come from backend/server.js and backend/routes/*.js (method and path).
 * Purposes are our own words. The upstream swagger document is not copied here.
 *
 *   node scripts/gen-operations.mjs
 *   node scripts/gen-operations.mjs --check
 *   node scripts/gen-operations.mjs --source-root /path/to/Jellystat --check
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const specPath = join(root, "spec", "api-inventory.json");
const routesPath = join(root, "jellystat.routes.json");
const outPath = join(root, "src", "operations.ts");
const PINNED_VERSION = "1.1.12";
const PINNED_LICENSE = "MIT";

const WRITE_GATE =
  "Requires confirm true and JELLYSTAT_ALLOW_WRITES=true. Otherwise this is a dry-run preview and no HTTP write is sent.";

function r(tool, action, summary, extra = {}) {
  return {
    write: false,
    destructive: false,
    reveal: false,
    pageOn: null,
    ...extra,
    tool,
    action,
    summary,
  };
}
function w(tool, action, summary, extra = {}) {
  const warning = extra.warning ?? `${summary} ${WRITE_GATE}`;
  return {
    write: true,
    destructive: false,
    reveal: false,
    pageOn: null,
    ...extra,
    tool,
    action,
    summary,
    warning,
  };
}

const str = (name, required = false) => ({ name, required, type: "string" });
const int = (name, required = false) => ({ name, required, type: "integer" });
const bool = (name, required = false) => ({ name, required, type: "boolean" });
const strs = (name, required = false) => ({ name, required, type: "string[]" });
const idList = (name, required = false) => ({ name, required, type: "idList" });
const oneOrMany = (name, required = false) => ({ name, required, type: "stringOrList" });

const PAGE = [
  int("page"),
  int("size"),
  str("sort"),
  bool("desc"),
  str("search"),
  str("filters"),
];
const PAGE_ITEMS = [int("page"), int("size"), str("sort"), bool("desc"), str("search")];
const DAYS = [int("days")];
const FILE = [str("filename", true)];

/** @type {Record<string, object>} */
const MAP = {
  "GET /api/getconfig": r("jellystat_settings", "config", "Read Jellystat server settings that are safe to show. The stored Jellyfin API key is not in this payload."),
  "GET /api/getLibraries": r("jellystat_library", "list", "List libraries stored in Jellystat."),
  "GET /api/getRecentlyAdded": r(
    "jellystat_library",
    "recently_added",
    "List recently added items Jellystat already knows. libraryid, limit, and GroupResults narrow the list.",
    { query: [str("libraryid"), int("limit"), bool("GroupResults")] },
  ),
  "POST /api/setconfig": w(
    "jellystat_settings",
    "set_config",
    "Save the Jellyfin or Emby host and API key. Jellystat calls that server to check the key before it stores them.",
    { body: [str("JF_HOST"), str("JF_API_KEY")] },
  ),
  "POST /api/setExternalUrl": w(
    "jellystat_settings",
    "set_external_url",
    "Save an external URL for the media server.",
    { body: [str("ExternalUrl", true)] },
  ),
  "POST /api/setPreferredAdmin": w(
    "jellystat_settings",
    "set_preferred_admin",
    "Save the preferred admin user id and username.",
    { body: [str("userid", true), str("username", true)] },
  ),
  "POST /api/setRequireLogin": w(
    "jellystat_settings",
    "set_require_login",
    "Turn the Jellystat login requirement on or off.",
    { body: [bool("REQUIRE_LOGIN", true)] },
  ),
  "POST /api/updateCredentials": w(
    "jellystat_settings",
    "update_credentials",
    "Change the Jellystat username and password. The current password is required.",
    {
      destructive: true,
      body: [str("username", true), str("current_password", true), str("new_password", true)],
    },
  ),
  "POST /api/updatePassword": w(
    "jellystat_settings",
    "update_password",
    "Change the Jellystat password. The current password is required.",
    { destructive: true, body: [str("current_password", true), str("new_password", true)] },
  ),
  "GET /api/TrackedLibraries": r(
    "jellystat_library",
    "tracked",
    "List media-server libraries with a Tracked flag. This calls the media server.",
  ),
  "POST /api/setExcludedLibraries": w(
    "jellystat_library",
    "set_excluded",
    "Toggle one library id in the excluded-library list.",
    { body: [str("libraryID", true)] },
  ),
  "GET /api/UntrackedUsers": r(
    "jellystat_users",
    "untracked",
    "List user ids that Jellystat is not tracking.",
  ),
  "POST /api/setUntrackedUsers": w(
    "jellystat_users",
    "set_untracked",
    "Toggle one user id in the untracked-user list. An array is rejected by Jellystat.",
    { body: [str("userId", true)] },
  ),
  "GET /api/keys": r(
    "jellystat_settings",
    "keys",
    "List API keys. Each key value is redacted.",
  ),
  "DELETE /api/keys": w(
    "jellystat_settings",
    "delete_key",
    "Delete one API key by its value.",
    { destructive: true, body: [str("key", true)] },
  ),
  "POST /api/keys": w(
    "jellystat_settings",
    "create_key",
    "Create an API key. The new key is returned once. Other key values in the list stay redacted.",
    { reveal: true, body: [str("name", true)] },
  ),
  "GET /api/getTaskSettings": r("jellystat_settings", "tasks", "Read scheduled task intervals."),
  "POST /api/setTaskSettings": w(
    "jellystat_settings",
    "set_tasks",
    "Set the interval in milliseconds for one named task.",
    { body: [str("taskname", true), int("Interval", true)] },
  ),
  "GET /api/getActivityMonitorSettings": r(
    "jellystat_settings",
    "activity_monitor",
    "Read activity-monitor poll intervals.",
  ),
  "POST /api/setActivityMonitorSettings": w(
    "jellystat_settings",
    "set_activity_monitor",
    "Set the active-session and idle poll intervals in milliseconds.",
    { body: [int("activeSessionsInterval", true), int("idleInterval", true)] },
  ),
  "GET /api/CheckForUpdates": r(
    "jellystat_settings",
    "updates",
    "Ask Jellystat whether a newer release is published.",
  ),
  "POST /api/getUserDetails": r(
    "jellystat_users",
    "details",
    "Read one stored user by userid.",
    { body: [str("userid", true)] },
  ),
  "POST /api/getLibrary": r(
    "jellystat_library",
    "get",
    "Read one stored library by libraryid.",
    { body: [str("libraryid", true)] },
  ),
  "POST /api/getLibraryItems": r(
    "jellystat_library",
    "items",
    "List items stored for one library.",
    { body: [str("libraryid", true)] },
  ),
  "POST /api/getSeasons": r(
    "jellystat_library",
    "seasons",
    "List seasons stored for one series Id.",
    { body: [str("Id", true)] },
  ),
  "POST /api/getEpisodes": r(
    "jellystat_library",
    "episodes",
    "List episodes stored for one season or series Id.",
    { body: [str("Id", true)] },
  ),
  "POST /api/getItemDetails": r(
    "jellystat_library",
    "item",
    "Read one stored item by Id, including play counts when Jellystat has them.",
    { body: [str("Id", true)] },
  ),
  "DELETE /api/item/purge": w(
    "jellystat_library",
    "purge_item",
    "Purge one archived item. withActivity also deletes matching playback rows.",
    { destructive: true, body: [str("id", true), bool("withActivity")] },
  ),
  "DELETE /api/library/purge": w(
    "jellystat_library",
    "purge_library",
    "Purge one library row and its items. withActivity also deletes playback rows.",
    { destructive: true, body: [str("id", true), bool("withActivity")] },
  ),
  "DELETE /api/libraryItems/purge": w(
    "jellystat_library",
    "purge_items",
    "Purge items that belong to one library. withActivity also deletes playback rows.",
    { destructive: true, body: [str("id", true), bool("withActivity")] },
  ),
  "GET /api/getBackupTables": r(
    "jellystat_settings",
    "backup_tables",
    "List backup tables and which ones are excluded.",
  ),
  "POST /api/setExcludedBackupTable": w(
    "jellystat_settings",
    "set_excluded_table",
    "Toggle one table name in the backup exclusion list.",
    { body: [str("table", true)] },
  ),
  "GET /api/getHistory": r(
    "jellystat_history",
    "list",
    "List grouped watch history. page and size select a page. Jellystat echoes current_page, pages, and size. A present desc query is treated as descending because query values are strings.",
    { pageOn: "page", query: PAGE },
  ),
  "POST /api/getLibraryHistory": r(
    "jellystat_history",
    "library",
    "List grouped watch history for one libraryid. page and size select a page.",
    { pageOn: "page", body: [str("libraryid", true)], query: PAGE },
  ),
  "POST /api/getItemHistory": r(
    "jellystat_history",
    "item",
    "List watch history for one itemid. page and size select a page.",
    { pageOn: "page", body: [str("itemid", true)], query: PAGE },
  ),
  "POST /api/getUserHistory": r(
    "jellystat_history",
    "user",
    "List watch history for one userid. page and size select a page.",
    { pageOn: "page", body: [str("userid", true)], query: PAGE },
  ),
  "POST /api/deletePlaybackActivity": w(
    "jellystat_history",
    "delete_activity",
    "Delete playback rows by primary key. ids is a list of row ids.",
    { destructive: true, body: [idList("ids", true)] },
  ),
  "POST /api/getActivityTimeLine": r(
    "jellystat_history",
    "timeline",
    "Read one user's activity timeline for a list of library ids.",
    { body: [str("userId", true), strs("libraries", true)] },
  ),
  "GET /api/stopTask": w(
    "jellystat_sync",
    "stop",
    "Stop a running task. task is a task-list key such as JellyfinSync, PartialJellyfinSync, Backup, or JellyfinPlaybackReportingPluginSync. This is a GET that stops work.",
    { destructive: true, query: [str("task", true)] },
  ),
  "GET /stats/getLibraryOverview": r(
    "jellystat_library",
    "overview",
    "Read the library overview counts.",
  ),
  "POST /stats/getMostViewedByType": r(
    "jellystat_stats",
    "most_viewed",
    "List most-watched items of one type over a number of days.",
    { body: [str("type", true), int("days")] },
  ),
  "POST /stats/getMostPopularByType": r(
    "jellystat_stats",
    "most_popular",
    "List most-popular items of one type over a number of days.",
    { body: [str("type", true), int("days")] },
  ),
  "POST /stats/getMostViewedLibraries": r(
    "jellystat_stats",
    "most_viewed_libraries",
    "List libraries by plays over a number of days.",
    { body: DAYS },
  ),
  "POST /stats/getMostUsedClient": r(
    "jellystat_stats",
    "most_used_client",
    "List clients by plays over a number of days.",
    { body: DAYS },
  ),
  "POST /stats/getMostActiveUsers": r(
    "jellystat_users",
    "most_active",
    "List users by plays over a number of days.",
    { body: DAYS },
  ),
  "GET /stats/getPlaybackActivity": r(
    "jellystat_history",
    "playback",
    "List raw playback activity. page and size select a page.",
    { pageOn: "page", query: PAGE },
  ),
  "GET /stats/getAllUserActivity": r(
    "jellystat_users",
    "all_activity",
    "Read combined activity for every user.",
  ),
  "POST /stats/getUserLastPlayed": r(
    "jellystat_users",
    "last_played",
    "Read the last played item for one userid.",
    { body: [str("userid", true)] },
  ),
  "POST /stats/getGlobalUserStats": r(
    "jellystat_users",
    "global_stats",
    "Read play totals for one userid over a number of hours.",
    { body: [str("userid", true), int("hours")] },
  ),
  "POST /stats/getGlobalItemStats": r(
    "jellystat_library",
    "global_item",
    "Read play totals for one itemid over a number of hours.",
    { body: [str("itemid", true), int("hours")] },
  ),
  "POST /stats/getGlobalLibraryStats": r(
    "jellystat_library",
    "global_library",
    "Read play totals for one libraryid over a number of hours.",
    { body: [str("libraryid", true), int("hours")] },
  ),
  "GET /stats/getLibraryCardStats": r(
    "jellystat_library",
    "cards",
    "Read card stats for every library.",
  ),
  "POST /stats/getLibraryCardStats": r(
    "jellystat_library",
    "cards_one",
    "Read card stats for one libraryid.",
    { body: [str("libraryid", true)] },
  ),
  "GET /stats/getLibraryMetadata": r(
    "jellystat_library",
    "metadata",
    "Read stored library metadata.",
  ),
  "POST /stats/getLibraryItemsWithStats": r(
    "jellystat_library",
    "items_with_stats",
    "List items in one library with play stats. page and size select a page.",
    { pageOn: "page", body: [str("libraryid", true)], query: PAGE_ITEMS },
  ),
  "POST /stats/getLibraryItemsPlayMethodStats": r(
    "jellystat_library",
    "items_play_method",
    "Read direct-play, direct-stream, and transcode counts for one library between two dates or over hours.",
    { body: [str("libraryid", true), int("hours"), str("startDate"), str("endDate")] },
  ),
  "POST /stats/getPlaybackMethodStats": r(
    "jellystat_stats",
    "playback_method",
    "Read playback-method counts over a number of days.",
    { body: DAYS },
  ),
  "POST /stats/getLibraryLastPlayed": r(
    "jellystat_library",
    "last_played",
    "Read the last played item in one library.",
    { body: [str("libraryid", true)] },
  ),
  "GET /stats/getViewsOverTime": r(
    "jellystat_stats",
    "views_over_time",
    "Read play counts over time. days limits the window.",
    { query: DAYS },
  ),
  "GET /stats/getViewsByDays": r(
    "jellystat_stats",
    "views_by_day",
    "Read play counts by weekday. days limits the window.",
    { query: DAYS },
  ),
  "GET /stats/getViewsByHour": r(
    "jellystat_stats",
    "views_by_hour",
    "Read play counts by hour of day. days limits the window.",
    { query: DAYS },
  ),
  "GET /stats/getViewsByLibraryType": r(
    "jellystat_stats",
    "views_by_type",
    "Read play counts by library type. days limits the window.",
    { query: DAYS },
  ),
  "GET /stats/getGenreUserStats": r(
    "jellystat_users",
    "genre_stats",
    "List genre play totals for one userid. page and size select a page.",
    { pageOn: "page", query: [str("userid", true), int("page"), int("size")] },
  ),
  "GET /stats/getGenreLibraryStats": r(
    "jellystat_stats",
    "genre_library",
    "List genre play totals for one libraryid. page and size select a page.",
    { pageOn: "page", query: [str("libraryid", true), int("page"), int("size")] },
  ),
  "GET /sync/beginSync": w(
    "jellystat_sync",
    "begin",
    "Start a full library sync. Jellystat holds the HTTP response until the task finishes. This is a GET that starts work.",
  ),
  "GET /sync/beginPartialSync": w(
    "jellystat_sync",
    "partial",
    "Start a recently-added sync. Jellystat holds the HTTP response until the task finishes. This is a GET that starts work.",
  ),
  "POST /sync/fetchItem": w(
    "jellystat_sync",
    "fetch_item",
    "Fetch one item from the media server. insert true writes it into Jellystat. itemId may be one id or a list.",
    { body: [oneOrMany("itemId", true), str("ParentId"), bool("insert")] },
  ),
  "GET /sync/syncPlaybackPluginData": w(
    "jellystat_sync",
    "playback_plugin",
    "Import history from the Jellyfin playback-reporting plugin. This is a GET that starts work.",
  ),
  "GET /backup/beginBackup": w(
    "jellystat_backup",
    "begin",
    "Start a backup task. Jellystat holds the HTTP response until the task finishes. This is a GET that writes a backup file.",
  ),
  "GET /backup/restore/{filename}": w(
    "jellystat_backup",
    "restore",
    "Restore a backup file that is already on the Jellystat server. This replaces stored rows.",
    { destructive: true, path: FILE },
  ),
  "GET /backup/files": r("jellystat_backup", "files", "List backup files on the Jellystat server."),
  "DELETE /backup/files/{filename}": w(
    "jellystat_backup",
    "delete_file",
    "Delete one backup file from the Jellystat server.",
    { destructive: true, path: FILE },
  ),
  "GET /proxy/getSessions": r(
    "jellystat_sessions",
    "now_playing",
    "Read current Jellyfin or Emby sessions. Jellystat proxies the media server /Sessions response.",
  ),
  "GET /proxy/getAdminUsers": r(
    "jellystat_users",
    "admins",
    "List administrator users from the media server.",
  ),
  "GET /proxy/getRecentlyAdded": r(
    "jellystat_library",
    "proxy_recent",
    "List recently added items by asking the media server. Optional libraryid.",
    { query: [str("libraryid")] },
  ),
  "POST /proxy/validateSettings": w(
    "jellystat_sessions",
    "validate",
    "Ask Jellystat to call a media-server URL with the given API key. Nothing is stored. The key is sent to that URL.",
    { body: [str("url", true), str("apikey", true)] },
  ),
  "GET /auth/isConfigured": r(
    "jellystat_settings",
    "configured",
    "Read whether first-time setup is finished, plus the Jellystat version. This route does not require the API key, but the client still sends x-api-token.",
  ),
  "POST /auth/createuser": w(
    "jellystat_settings",
    "create_user",
    "Create the first Jellystat user during setup. Jellystat rejects this after setup is finished.",
    { body: [str("username", true), str("password", true)] },
  ),
  "POST /auth/configSetup": w(
    "jellystat_settings",
    "config_setup",
    "Save the media server URL and API key during first-time setup.",
    { body: [str("JF_HOST"), str("JF_API_KEY")] },
  ),
  "POST /utils/geolocateIp": r(
    "jellystat_settings",
    "geolocate",
    "Look up one IP address. This does not change Jellystat data. Jellystat may call an external geolocation service.",
    { body: [str("ipAddress", true)] },
  ),
  "GET /logs/getLogs": r("jellystat_settings", "logs", "Read recent Jellystat task log lines."),
};

function excludeReason(method, path) {
  const key = `${method} ${path}`;
  const reasons = {
    "POST /auth/login":
      "Password login returns a JWT. This connector authenticates with the x-api-token header from Settings, verified in backend/server.js.",
    "GET /proxy/web/assets/img/devices/":
      "Device artwork proxy. The response is an image, not a JSON statistics document.",
    "GET /proxy/Items/Images/Backdrop/":
      "Backdrop image proxy. The response is an image, not a JSON statistics document.",
    "GET /proxy/Items/Images/Primary/":
      "Primary image proxy. The response is an image, not a JSON statistics document.",
    "GET /proxy/Users/Images/Primary/":
      "User image proxy. The response is an image, not a JSON statistics document.",
    "POST /backup/upload":
      "Multipart file upload (field name file). This connector sends JSON only. List and restore files that are already on the server.",
    "GET /backup/files/{filename}":
      "Backup file download via res.download. The body is the backup file, not a JSON document. List names with jellystat_backup files.",
    "GET /webhooks":
      "The webhooks router is commented out in backend/server.js and is not mounted.",
    "GET /webhooks/{id}":
      "The webhooks router is commented out in backend/server.js and is not mounted.",
    "POST /webhooks":
      "The webhooks router is commented out in backend/server.js and is not mounted.",
    "PUT /webhooks/{id}":
      "The webhooks router is commented out in backend/server.js and is not mounted.",
    "DELETE /webhooks/{id}":
      "The webhooks router is commented out in backend/server.js and is not mounted.",
    "POST /webhooks/{id}/test":
      "The webhooks router is commented out in backend/server.js and is not mounted.",
    "POST /webhooks/{id}/trigger-monthly":
      "The webhooks router is commented out in backend/server.js and is not mounted.",
    "GET /webhooks/event-status":
      "The webhooks router is commented out in backend/server.js and is not mounted.",
    "POST /webhooks/toggle-event/{eventType}":
      "The webhooks router is commented out in backend/server.js and is not mounted.",
  };
  return reasons[key];
}

function treeHash(files, routes) {
  const lines = [
    ...files.map((file) => `${file.path} ${file.sha256}`),
    ...routes.map((route) => `${route.method} ${route.path} ${route.operationId}`),
  ];
  return createHash("sha256")
    .update(`${lines.join("\n")}\n`)
    .digest("hex");
}

function loadInventory() {
  const inventory = JSON.parse(readFileSync(specPath, "utf8"));
  if (inventory.version !== PINNED_VERSION) {
    throw new Error(`Inventory version ${inventory.version} != ${PINNED_VERSION}`);
  }
  if (inventory.license !== PINNED_LICENSE) {
    throw new Error(`Inventory license ${inventory.license} != ${PINNED_LICENSE}`);
  }
  const hashed = treeHash(inventory.files, inventory.routes);
  if (inventory.routeTreeSha256 !== hashed) {
    throw new Error(
      `routeTreeSha256 mismatch. Inventory has ${inventory.routeTreeSha256}, computed ${hashed}.`,
    );
  }
  return inventory;
}

function verifySource(inventory, sourceRoot) {
  for (const file of inventory.files) {
    const bytes = readFileSync(join(sourceRoot, file.path));
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (digest !== file.sha256) {
      throw new Error(`sha256 mismatch for ${file.path}`);
    }
  }
}

function buildRow(operation, mapped) {
  const path = mapped.path ?? [];
  const query = mapped.query ?? [];
  const body = mapped.body ?? [];
  const client = mapped.client ?? [];
  const header = mapped.header ?? [];
  const fields = [
    ...path.map((field) => ({ ...field, in: "path" })),
    ...query.map((field) => ({ ...field, in: "query" })),
    ...client.map((field) => ({ ...field, in: "client" })),
    ...header.map((field) => ({ ...field, in: "header" })),
  ];
  return {
    method: operation.method,
    path: operation.path,
    routeId: operation.operationId,
    operationId: operation.operationId,
    tool: mapped.tool,
    action: mapped.action,
    write: mapped.write,
    destructive: mapped.destructive,
    kind: "json",
    reveal: mapped.reveal === true,
    pageOn: mapped.pageOn ?? null,
    summary: mapped.summary,
    pathParams: path.map((field) => field.name),
    queryParams: query.map((field) => field.name),
    fields,
    bodyFields: body.map((field) => ({
      name: field.name,
      type: field.type,
      required: field.required,
    })),
    headerFields: header.map((field) => ({
      name: field.name,
      type: field.type,
      required: field.required,
    })),
    warnings: mapped.warning === undefined ? [] : [mapped.warning],
  };
}

function planOperations(operations) {
  for (const key of Object.keys(MAP)) {
    if (!operations.some((item) => `${item.method} ${item.path}` === key)) {
      throw new Error(`Mapped route is not in the inventory: ${key}`);
    }
  }
  const rows = [];
  const exclusions = [];
  const pairs = new Set();
  const missing = [];
  for (const operation of operations) {
    const key = `${operation.method} ${operation.path}`;
    const mapped = MAP[key];
    if (mapped !== undefined) {
      if (!/^jellystat_[a-z0-9_]+$/.test(mapped.tool)) {
        throw new Error(`Bad tool name ${mapped.tool}`);
      }
      const pair = `${mapped.tool}:${mapped.action}`;
      if (pairs.has(pair)) throw new Error(`Duplicate tool action ${pair}`);
      pairs.add(pair);
      rows.push(buildRow(operation, mapped));
      continue;
    }
    const reason = excludeReason(operation.method, operation.path);
    if (reason === undefined) {
      missing.push(key);
      continue;
    }
    if (reason.length < 20) throw new Error(`Exclusion reason too short for ${key}`);
    exclusions.push({
      method: operation.method,
      path: operation.path,
      routeId: operation.operationId,
      operationId: operation.operationId,
      reason,
    });
  }
  if (missing.length > 0) {
    throw new Error(`Unmapped Jellystat operations (map or exclude each): ${missing.join(", ")}`);
  }
  return { rows, exclusions };
}

function tsString(value) {
  return JSON.stringify(value);
}

function emitObjectList(items, indent) {
  if (items.length === 0) return "[]";
  if (items.length === 1) return `[${items[0]}]`;
  const inner = indent + "  ";
  return `[\n${items.map((item) => `${inner}${item}`).join(",\n")},\n${indent}]`;
}

function emitFields(fields, withIn, indent) {
  const items = fields.map((field) => {
    const loc = withIn && field.in !== undefined ? `, in: ${tsString(field.in)}` : "";
    return `{ name: ${tsString(field.name)}, type: ${tsString(field.type)}, required: ${field.required}${loc} }`;
  });
  return emitObjectList(items, indent);
}

function emitRow(row) {
  const warningItems = row.warnings.map((item) => tsString(item));
  const oneLineWarnings = `[${warningItems.join(", ")}]`;
  const warnings =
    warningItems.length === 0
      ? "[]"
      : oneLineWarnings.length <= 80
        ? oneLineWarnings
        : `[\n      ${warningItems.join(",\n      ")},\n    ]`;
  const pageOn = row.pageOn === null ? "null" : tsString(row.pageOn);
  return `  row(${tsString(row.method)}, ${tsString(row.path)}, ${tsString(row.tool)}, {
    action: ${tsString(row.action)},
    routeId: ${tsString(row.routeId)},
    operationId: ${tsString(row.operationId)},
    write: ${row.write},
    destructive: ${row.destructive},
    kind: ${tsString(row.kind)},
    reveal: ${row.reveal},
    pageOn: ${pageOn},
    summary: ${tsString(row.summary)},
    pathParams: [${row.pathParams.map((name) => tsString(name)).join(", ")}],
    queryParams: [${row.queryParams.map((name) => tsString(name)).join(", ")}],
    fields: ${emitFields(row.fields, true, "    ")},
    bodyFields: ${emitFields(row.bodyFields, false, "    ")},
    headerFields: ${emitFields(row.headerFields, false, "    ")},
    warnings: ${warnings},
  })`;
}

function emitExclusions(exclusions) {
  if (exclusions.length === 0) return "";
  return exclusions
    .map(
      (row) => `  {
    method: ${tsString(row.method)},
    path: ${tsString(row.path)},
    routeId: ${tsString(row.routeId)},
    operationId: ${tsString(row.operationId)},
    reason:
      ${tsString(row.reason)},
  }`,
    )
    .join(",\n");
}

function emitOperations(rows, exclusions) {
  return `/** Generated by scripts/gen-operations.mjs from CyferShepard/Jellystat 1.1.12 spec/api-inventory.json. Do not edit by hand. */

import { ConnectorError } from "./errors.js";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
export type ResponseKind = "json" | "empty" | "text";
export type PageOn = "page";

export interface FieldSchema {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly in?: "path" | "query" | "client" | "header";
}

export interface Operation {
  readonly method: HttpMethod;
  readonly path: string;
  readonly routeId: string;
  readonly tool: string;
  readonly action: string;
  readonly operationId: string;
  readonly write: boolean;
  readonly destructive: boolean;
  readonly kind: ResponseKind;
  readonly reveal: boolean;
  readonly pageOn: PageOn | null;
  readonly summary: string;
  readonly pathParams: readonly string[];
  readonly queryParams: readonly string[];
  readonly fields: readonly FieldSchema[];
  readonly bodyFields: readonly FieldSchema[];
  readonly headerFields: readonly FieldSchema[];
  readonly warnings: readonly string[];
}

export interface ExcludedOperation {
  readonly method: HttpMethod;
  readonly path: string;
  readonly routeId: string;
  readonly operationId: string;
  readonly reason: string;
}

function row(
  method: HttpMethod,
  path: string,
  tool: string,
  options: {
    action: string;
    routeId: string;
    operationId: string;
    write: boolean;
    destructive: boolean;
    kind: ResponseKind;
    reveal: boolean;
    pageOn: PageOn | null;
    summary: string;
    pathParams: readonly string[];
    queryParams: readonly string[];
    fields: readonly FieldSchema[];
    bodyFields: readonly FieldSchema[];
    headerFields: readonly FieldSchema[];
    warnings: readonly string[];
  },
): Operation {
  return {
    method,
    path,
    tool,
    action: options.action,
    routeId: options.routeId,
    operationId: options.operationId,
    write: options.write,
    destructive: options.destructive,
    kind: options.kind,
    reveal: options.reveal,
    pageOn: options.pageOn,
    summary: options.summary,
    pathParams: options.pathParams,
    queryParams: options.queryParams,
    fields: options.fields,
    bodyFields: options.bodyFields,
    headerFields: options.headerFields,
    warnings: options.warnings,
  };
}

export const SOURCE_VERSION = ${tsString(PINNED_VERSION)};

export const OPERATIONS: readonly Operation[] = [
${rows.map((item) => emitRow(item)).join(",\n")},
];

export const EXCLUSIONS: readonly ExcludedOperation[] = [${exclusions.length === 0 ? "" : `\n${emitExclusions(exclusions)}\n`}];

export function toolNames(): string[] {
  return [...new Set(OPERATIONS.map((operation) => operation.tool))].sort();
}

export function operationsForTool(name: string): Operation[] {
  return OPERATIONS.filter((operation) => operation.tool === name);
}

export function toolIsWrite(name: string): boolean {
  return OPERATIONS.some((operation) => operation.tool === name && operation.write);
}

export function requireOp(tool: string, action: string): Operation {
  const found = OPERATIONS.find(
    (operation) => operation.tool === tool && operation.action === action,
  );
  if (found === undefined) {
    throw new ConnectorError("input", \`Unknown Jellystat operation \${tool} \${action}.\`);
  }
  return found;
}
`;
}

function catalog(inventory, plan) {
  return {
    source: {
      project: inventory.project,
      version: inventory.version,
      license: inventory.license,
      commit: inventory.commit,
      root: inventory.root,
      sourceSha256: inventory.sourceSha256,
      routeTreeSha256: inventory.routeTreeSha256,
      files: inventory.files,
    },
    operations: inventory.routes.map((operation) => {
      const row = plan.rows.find((item) => item.routeId === operation.operationId);
      const excluded = plan.exclusions.find((item) => item.operationId === operation.operationId);
      if (row !== undefined) {
        return {
          method: operation.method,
          path: operation.path,
          operationId: operation.operationId,
          sourceFile: operation.sourceFile,
          exclude: false,
          tool: row.tool,
          action: row.action,
          write: row.write,
          destructive: row.destructive,
          summary: row.summary,
        };
      }
      if (excluded !== undefined) {
        return {
          method: operation.method,
          path: operation.path,
          operationId: operation.operationId,
          sourceFile: operation.sourceFile,
          exclude: true,
          reason: excluded.reason,
        };
      }
      throw new Error(`Missing plan for ${operation.operationId}`);
    }),
  };
}

function readFlag(flag) {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${flag} needs a value`);
  }
  return value;
}

function main() {
  const check = process.argv.includes("--check");
  const sourceRoot = readFlag("--source-root");
  const inventory = loadInventory();
  if (sourceRoot !== undefined) verifySource(inventory, sourceRoot);
  const plan = planOperations(inventory.routes);
  const operationsText = emitOperations(plan.rows, plan.exclusions);
  const catalogJson = `${JSON.stringify(catalog(inventory, plan), null, 2)}\n`;
  const summary = `${plan.rows.length} mapped routes, ${plan.exclusions.length} excluded routes, ${plan.rows.length} registry actions\n`;
  if (check) {
    const currentOps = readFileSync(outPath, "utf8");
    const currentRoutes = readFileSync(routesPath, "utf8");
    if (currentOps !== operationsText || currentRoutes !== catalogJson) {
      throw new Error(
        "Generated operations are stale. Run node scripts/gen-operations.mjs and commit the result.",
      );
    }
    process.stderr.write(summary);
    return;
  }
  writeFileSync(outPath, operationsText);
  writeFileSync(routesPath, catalogJson);
  process.stderr.write(summary);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main();
  } catch (error) {
    const message = error instanceof Error ? error.message : "generator failed";
    process.stderr.write(`${message}\n`);
    process.exit(1);
  }
}
