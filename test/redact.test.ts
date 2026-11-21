import { describe, expect, it } from "vitest";
import { createSecretScope, redact, redactUnknown, REDACTED } from "../src/redact.js";
import { API_TOKEN } from "./harness.js";

const JF_KEY = "jf_api_key_value_00099";
const PASSWORD = "jellystat_password_00099";

describe("config secret redaction", () => {
  const payload = {
    name: "mcp-live",
    key: JF_KEY,
    JF_API_KEY: JF_KEY,
    password: PASSWORD,
    PlaySessionId: "play-session-keep-99",
    activeSessionsInterval: 10000,
    configuration: {
      username: "alice",
      password: PASSWORD,
      note: `token ${API_TOKEN}`,
    },
    session: { sid: "sess-secret-value-99" },
    link: `https://user:${PASSWORD}@jellyfin.example/web/`,
  };

  it("redacts API keys, passwords, JWTs, and session secrets", () => {
    const scope = createSecretScope([API_TOKEN], payload);
    const shown = JSON.stringify(redactUnknown(payload, scope));
    expect(shown).not.toContain(API_TOKEN);
    expect(shown).not.toContain(encodeURIComponent(API_TOKEN));
    expect(shown).not.toContain(JF_KEY);
    expect(shown).not.toContain(PASSWORD);
    expect(shown).not.toContain("sess-secret-value-99");
    expect(shown).toContain("alice");
    expect(shown).toContain("play-session-keep-99");
    expect(shown).toContain("10000");
    const parsed = JSON.parse(shown) as {
      key: string;
      JF_API_KEY: string;
      password: string;
      PlaySessionId: string;
      activeSessionsInterval: number;
      configuration: { username: string; password: string };
      session: string;
    };
    expect(parsed.key).toBe(REDACTED);
    expect(parsed.JF_API_KEY).toBe(REDACTED);
    expect(parsed.password).toBe(REDACTED);
    expect(parsed.PlaySessionId).toBe("play-session-keep-99");
    expect(parsed.activeSessionsInterval).toBe(10000);
    expect(parsed.configuration.username).toBe("alice");
    expect(parsed.configuration.password).toBe(REDACTED);
    expect(parsed.session).toBe(REDACTED);
  });

  it("masks exact, percent-encoded, and JSON-escaped forms", () => {
    const scope = createSecretScope([API_TOKEN]);
    const escaped = JSON.stringify(API_TOKEN).slice(1, -1);
    const jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VyIjoxfQ.w7krszfQkI7cCzgAwLNyEC_q";
    const text = `exact ${API_TOKEN} enc ${encodeURIComponent(API_TOKEN)} json ${escaped} user https://token:${API_TOKEN}@jellystat.example/api header x-api-token: ${API_TOKEN} jwt ${jwt}`;
    const shown = redact(text, scope.maskable);
    expect(shown).not.toContain(API_TOKEN);
    expect(shown).not.toContain(encodeURIComponent(API_TOKEN));
    expect(shown).not.toContain(escaped);
    expect(shown).not.toContain(jwt);
    expect(shown).toContain(`${REDACTED}@`);
    expect(shown).toContain("x-api-token: [redacted]");
  });
});
