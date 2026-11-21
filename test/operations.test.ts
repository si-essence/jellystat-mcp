import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXCLUSIONS, OPERATIONS, SOURCE_VERSION, toolNames } from "../src/operations.js";

interface InventoryFile {
  path: string;
  sha256: string;
}

interface InventoryRoute {
  method: string;
  path: string;
  operationId: string;
}

interface Inventory {
  project: string;
  version: string;
  license: string;
  sourceSha256: string;
  routeTreeSha256: string;
  files: InventoryFile[];
  routes: InventoryRoute[];
}

function loadInventory(): Inventory {
  return JSON.parse(
    readFileSync(new URL("../spec/api-inventory.json", import.meta.url), "utf8"),
  ) as Inventory;
}

function treeHash(files: InventoryFile[], routes: InventoryRoute[]): string {
  const lines = [
    ...files.map((file) => `${file.path} ${file.sha256}`),
    ...routes.map((route) => `${route.method} ${route.path} ${route.operationId}`),
  ];
  return createHash("sha256")
    .update(`${lines.join("\n")}\n`)
    .digest("hex");
}

describe("Jellystat inventory", () => {
  const inventory = loadInventory();

  it("pins Jellystat 1.1.12 MIT and a self-consistent route tree", () => {
    expect(inventory.project).toBe("CyferShepard/Jellystat");
    expect(inventory.version).toBe("1.1.12");
    expect(inventory.license).toBe("MIT");
    expect(SOURCE_VERSION).toBe("1.1.12");
    expect(inventory.routeTreeSha256).toBe(treeHash(inventory.files, inventory.routes));
    expect(inventory.routes).toHaveLength(97);
    expect(OPERATIONS).toHaveLength(81);
    expect(EXCLUSIONS).toHaveLength(16);
  });

  it("maps or excludes every inventory route exactly once", () => {
    const mapped = new Set(OPERATIONS.map((row) => `${row.method} ${row.path}`));
    const excluded = new Set(EXCLUSIONS.map((row) => `${row.method} ${row.path}`));
    for (const route of inventory.routes) {
      const key = `${route.method} ${route.path}`;
      const inMap = mapped.has(key);
      const inEx = excluded.has(key);
      expect(inMap || inEx, key).toBe(true);
      expect(inMap && inEx, key).toBe(false);
    }
    expect(mapped.size + excluded.size).toBe(inventory.routes.length);
  });

  it("publishes eight tools and gates every write", () => {
    expect(toolNames()).toEqual([
      "jellystat_backup",
      "jellystat_history",
      "jellystat_library",
      "jellystat_sessions",
      "jellystat_settings",
      "jellystat_stats",
      "jellystat_sync",
      "jellystat_users",
    ]);
    const writes = OPERATIONS.filter((operation) => operation.write);
    expect(writes.length).toBeGreaterThan(0);
    for (const operation of writes) {
      expect(operation.warnings.join(" ")).toContain("JELLYSTAT_ALLOW_WRITES=true");
      expect(operation.warnings.join(" ")).toContain("confirm");
    }
    const pages = OPERATIONS.filter((operation) => operation.pageOn === "page");
    expect(pages.length).toBe(8);
    expect(pages.every((operation) => operation.queryParams.includes("page"))).toBe(true);
  });
});
