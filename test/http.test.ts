import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ConnectorError } from "../src/errors.js";
import { API_TOKEN, jsonResponse, requestUrl, runtimeFor, tokenHeader } from "./harness.js";

describe("HttpClient", () => {
  it("sends x-api-token and never puts the key in the URL", async () => {
    const fetchImpl = vi.fn<typeof fetch>((input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("x-api-token")).toBe(tokenHeader());
      expect(headers.get("authorization")).toBeNull();
      expect(requestUrl(input)).not.toContain(API_TOKEN);
      expect(requestUrl(input)).not.toContain(encodeURIComponent(API_TOKEN));
      expect(init?.redirect).toBe("manual");
      expect(headers.get("accept")).toBe("application/json");
      return Promise.resolve(jsonResponse({ version: "1.1.12" }));
    });
    const runtime = runtimeFor(fetchImpl);
    const body = await runtime.client.getJson(
      { path: "api/getconfig", query: undefined, ttlSec: 0 },
      z.object({ version: z.string() }),
    );
    expect(body.version).toBe("1.1.12");
  });

  it("maps 400, 401, 403, 404, 422, and 429 with one fetch and no retry", async () => {
    const encoded = encodeURIComponent(API_TOKEN);
    const cases: { status: number; body: unknown; code: string }[] = [
      { status: 400, body: { error: `SIMULATED bad ${API_TOKEN}` }, code: "input" },
      { status: 401, body: `SIMULATED unauthorized ${API_TOKEN}`, code: "unauthorized" },
      { status: 403, body: { message: `SIMULATED forbidden ${encoded}` }, code: "forbidden" },
      { status: 404, body: `SIMULATED not found ${JSON.stringify(API_TOKEN)}`, code: "not_found" },
      { status: 422, body: { message: "SIMULATED invalid" }, code: "input" },
      { status: 429, body: `SIMULATED slow ${API_TOKEN}`, code: "rate_limit" },
    ];
    for (const item of cases) {
      const fetchImpl = vi.fn<typeof fetch>(() =>
        Promise.resolve(
          jsonResponse(
            item.body,
            item.status,
            item.status === 429 ? { "retry-after": "3" } : undefined,
          ),
        ),
      );
      const runtime = runtimeFor(fetchImpl);
      try {
        await runtime.client.getJson(
          { path: "api/getconfig", query: undefined, ttlSec: 0 },
          z.unknown(),
        );
        throw new Error(`expected ${item.code}`);
      } catch (error) {
        expect(error).toBeInstanceOf(ConnectorError);
        if (!(error instanceof ConnectorError)) throw error;
        expect(error.code).toBe(item.code);
        expect(error.message).not.toContain(API_TOKEN);
        expect(error.message).not.toContain(encoded);
        if (item.status === 429) expect(error.message).toContain("retry after 3s");
      }
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("accepts a plain-text Jellystat sentence", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse("Settings updated succesfully")),
    );
    const runtime = runtimeFor(fetchImpl);
    const body = await runtime.client.postJson(
      { path: "api/setRequireLogin", query: undefined, body: { REQUIRE_LOGIN: true }, headers: undefined },
      z.unknown(),
    );
    expect(body).toBe("Settings updated succesfully");
  });

  it("refuses redirects", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 302, headers: { location: "/login" } })),
    );
    const runtime = runtimeFor(fetchImpl);
    await expect(
      runtime.client.getJson({ path: "api/getconfig", query: undefined, ttlSec: 0 }, z.unknown()),
    ).rejects.toThrow(/redirect/i);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
