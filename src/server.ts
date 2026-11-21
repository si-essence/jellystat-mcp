import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { toolDescription, toolName } from "./brand.js";
import { CONNECTOR_NAME, CONNECTOR_TITLE, CONNECTOR_VERSION } from "./constants.js";
import {
  backupInput,
  historyInput,
  libraryInput,
  sessionsInput,
  settingsInput,
  statsInput,
  syncInput,
  usersInput,
} from "./fields.js";
import {
  handleBackup,
  handleHistory,
  handleLibrary,
  handleSessions,
  handleSettings,
  handleStats,
  handleSync,
  handleUsers,
} from "./handlers.js";
import { toolIsWrite } from "./operations.js";
import type { Runtime } from "./runtime.js";
import {
  READ_ONLY_REMOTE,
  WRITE_DESTRUCTIVE,
  registerConnectorTool,
  type ToolAnnotations,
  type ToolContext,
} from "./tools.js";

export function createServer(runtime: Runtime): McpServer {
  const server = new McpServer({
    name: CONNECTOR_NAME,
    title: CONNECTOR_TITLE,
    version: CONNECTOR_VERSION,
  });
  const ctx: ToolContext = { secrets: runtime.secrets, logger: runtime.logger };

  registerConnectorTool(
    server,
    {
      name: toolName("jellystat_library"),
      description: toolDescription(
        "Read Jellystat libraries, items, seasons, episodes, overview, card stats, and recently added rows. Purge and exclusion writes run only when confirm is true and JELLYSTAT_ALLOW_WRITES=true. Otherwise the tool returns a dry-run and sends nothing. Paginated actions items_with_stats add next_page when Jellystat returns current_page and pages.",
      ),
      inputSchema: libraryInput,
      annotations: annotationsFor("jellystat_library"),
      handler: (args) => handleLibrary(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("jellystat_users"),
      description: toolDescription(
        "Read Jellystat users, most-active users, last played, global user stats, genre totals, and media-server admins. set_untracked toggles one user and runs only when confirm is true and JELLYSTAT_ALLOW_WRITES=true. genre_stats is paginated and returns next_page when more pages exist.",
      ),
      inputSchema: usersInput,
      annotations: annotationsFor("jellystat_users"),
      handler: (args) => handleUsers(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("jellystat_history"),
      description: toolDescription(
        "Read watch history, playback activity, and a user activity timeline. list, library, item, user, and playback accept page and size and return next_page. delete_activity removes playback rows only when confirm is true and JELLYSTAT_ALLOW_WRITES=true.",
      ),
      inputSchema: historyInput,
      annotations: annotationsFor("jellystat_history"),
      handler: (args) => handleHistory(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("jellystat_stats"),
      description: toolDescription(
        "Read most-watched and most-popular items, library and client rankings, playback-method counts, and views over time, by weekday, by hour, and by library type. genre_library is paginated. Reads only.",
      ),
      inputSchema: statsInput,
      annotations: annotationsFor("jellystat_stats"),
      handler: (args) => handleStats(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("jellystat_sessions"),
      description: toolDescription(
        "Read now-playing sessions proxied from Jellyfin or Emby. validate asks Jellystat to call a media-server URL with an API key and stores nothing. That call runs only when confirm is true and JELLYSTAT_ALLOW_WRITES=true.",
      ),
      inputSchema: sessionsInput,
      annotations: annotationsFor("jellystat_sessions"),
      handler: (args) => handleSessions(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("jellystat_settings"),
      description: toolDescription(
        "Read config, task intervals, activity-monitor intervals, backup tables, update check, setup state, and task logs. API key values are redacted. Settings, password, key, and first-time setup writes run only when confirm is true and JELLYSTAT_ALLOW_WRITES=true. create_key returns the new key once.",
      ),
      inputSchema: settingsInput,
      annotations: annotationsFor("jellystat_settings"),
      handler: (args) => handleSettings(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("jellystat_sync"),
      description: toolDescription(
        "Start a full sync, a partial sync, a playback-plugin import, or fetch one item, or stop a running task. Jellystat uses GET for several of these and holds the response until the task ends. Nothing is sent unless confirm is true and JELLYSTAT_ALLOW_WRITES=true.",
      ),
      inputSchema: syncInput,
      annotations: annotationsFor("jellystat_sync"),
      handler: (args) => handleSync(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("jellystat_backup"),
      description: toolDescription(
        "List backup files, start a backup, restore a file already on the server, or delete a backup file. begin and restore are GET requests that change data. They run only when confirm is true and JELLYSTAT_ALLOW_WRITES=true. File upload and file download are not exposed.",
      ),
      inputSchema: backupInput,
      annotations: annotationsFor("jellystat_backup"),
      handler: (args) => handleBackup(runtime, args),
    },
    ctx,
  );
  return server;
}

function annotationsFor(name: string): ToolAnnotations {
  return toolIsWrite(name) ? WRITE_DESTRUCTIVE : READ_ONLY_REMOTE;
}
