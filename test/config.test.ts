import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { expandEnvVars, loadConfig, parseConfig, stripJsonComments } from "../src/config/load";
import { collapsePreset, normalizeConfig } from "../src/config/schema";

describe("stripJsonComments", () => {
  it("removes line and block comments but keeps strings", () => {
    const input = `{
      // a line comment
      "url": "http://x/v1", /* inline */ "n": 1
    }`;
    expect(JSON.parse(stripJsonComments(input))).toEqual({ url: "http://x/v1", n: 1 });
  });
  it("does not touch // inside a string value", () => {
    const parsed = JSON.parse(stripJsonComments(`{"u":"https://a.com/v1"}`));
    expect(parsed.u).toBe("https://a.com/v1");
  });
});

describe("expandEnvVars", () => {
  afterEach(() => {
    delete process.env.MY_KEY;
  });
  it("replaces ${VAR} everywhere, empty when unset", () => {
    process.env.MY_KEY = "secret-123";
    expect(expandEnvVars({ a: "${MY_KEY}", b: ["${MISSING}"] })).toEqual({ a: "secret-123", b: [""] });
  });
});

describe("normalizeConfig", () => {
  it("expands a preset target to custom + baseUrl and keeps credentialName", () => {
    const cfg = normalizeConfig({
      routes: [{ alias: "a", strategy: "failover", targets: [{ upstream: "groq", model: "llama-3.3-70b-versatile" }] }],
    });
    const t = cfg.routes[0]!.targets[0]!;
    expect(t.upstream).toBe("custom");
    expect(t.baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(t.credentialName).toBe("groq");
  });
  it("throws on an invalid route", () => {
    expect(() => normalizeConfig({ routes: [{ alias: "bad alias", strategy: "cost", targets: [] }] })).toThrow();
  });
  it("defaults guardrails to block/redact", () => {
    const cfg = normalizeConfig({});
    expect(cfg.guardrails.prompt).toBe("block");
    expect(cfg.guardrails.completion).toBe("redact");
  });
});

describe("collapsePreset", () => {
  it("maps a known base URL back to its preset name", () => {
    const collapsed = collapsePreset({ upstream: "custom", model: "m", baseUrl: "https://api.groq.com/openai/v1" });
    expect(collapsed.upstream).toBe("groq");
    expect(collapsed.baseUrl).toBeUndefined();
    expect(collapsed.credentialName).toBe("groq");
  });
});

describe("parseConfig round trip", () => {
  it("parses a JSONC config with env vars", () => {
    process.env.OAI = "sk-test";
    const cfg = parseConfig(`{
      // config
      "port": 9000,
      "credentials": { "openai": "\${OAI}" },
      "routes": []
    }`);
    expect(cfg.port).toBe(9000);
    expect(cfg.credentials.openai).toBe("sk-test");
    delete process.env.OAI;
  });
});

describe("env overrides", () => {
  afterEach(() => {
    delete process.env.HOST;
    delete process.env.AXIORANK_GATEWAY_HOST;
  });
  it("HOST and AXIORANK_GATEWAY_HOST override the configured host (containers)", () => {
    const dir = mkdtempSync(join(tmpdir(), "axr-cfg-"));
    const p = join(dir, "axiorank.gateway.json");
    writeFileSync(p, JSON.stringify({ host: "127.0.0.1", routes: [] }));
    expect(loadConfig(p).config.host).toBe("127.0.0.1");
    process.env.AXIORANK_GATEWAY_HOST = "0.0.0.0";
    expect(loadConfig(p).config.host).toBe("0.0.0.0");
    delete process.env.AXIORANK_GATEWAY_HOST;
    process.env.HOST = "::";
    expect(loadConfig(p).config.host).toBe("::");
  });
});
