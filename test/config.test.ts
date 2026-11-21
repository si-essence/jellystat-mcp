import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const base = {
  JELLYSTAT_URL: "http://127.0.0.1:3000",
  JELLYSTAT_API_KEY: "js_throwawaytoken99",
};

describe("loadConfig", () => {
  it("requires an origin and an API key", () => {
    expect(() => loadConfig({}, [])).toThrow(/JELLYSTAT_URL/);
    expect(() => loadConfig({ JELLYSTAT_URL: base.JELLYSTAT_URL }, [])).toThrow(/JELLYSTAT_API_KEY/);
  });

  it("rejects userinfo, an /api prefix, and non-literal write flags", () => {
    expect(() =>
      loadConfig({ ...base, JELLYSTAT_URL: "http://user:pass@127.0.0.1:3000" }, []),
    ).toThrow(/userinfo/);
    expect(() => loadConfig({ ...base, JELLYSTAT_URL: "http://127.0.0.1:3000/api" }, [])).toThrow(
      /api_prefix/,
    );
    expect(loadConfig({ ...base, JELLYSTAT_ALLOW_WRITES: "TRUE" }, []).allowWrites).toBe(false);
    expect(loadConfig({ ...base, JELLYSTAT_ALLOW_WRITES: "true" }, []).allowWrites).toBe(true);
  });

  it("keeps a JS_BASE_URL path prefix", () => {
    const config = loadConfig({ ...base, JELLYSTAT_URL: "http://127.0.0.1:3000/jellystat/" }, []);
    expect(config.baseUrl).toBe("http://127.0.0.1:3000/jellystat");
  });

  it("reads JELLYSTAT_API_KEY_FILE when JELLYSTAT_API_KEY is unset", () => {
    const dir = mkdtempSync(join(tmpdir(), "jellystat-key-"));
    const file = join(dir, "key");
    writeFileSync(file, "js_filetoken000099\n", { mode: 0o600 });
    const config = loadConfig({ JELLYSTAT_URL: base.JELLYSTAT_URL, JELLYSTAT_API_KEY_FILE: file }, []);
    expect(config.secret).toBe("js_filetoken000099");
    expect(config.authorization).toBe("js_filetoken000099");
    expect(config.baseUrl).toBe("http://127.0.0.1:3000");
  });
});
