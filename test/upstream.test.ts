import { describe, expect, it } from "vitest";
import { buildUpstreamTarget, isLocalBaseUrl, PRESETS } from "../src/router/upstream";

describe("buildUpstreamTarget", () => {
  it("uses Bearer for openai/openrouter/custom", () => {
    expect(buildUpstreamTarget({ kind: "openai" }, "chat/completions", "sk-1")).toEqual({
      url: "https://api.openai.com/v1/chat/completions",
      headers: { "content-type": "application/json", authorization: "Bearer sk-1" },
    });
    expect(buildUpstreamTarget({ kind: "openrouter" }, "chat/completions", "or-1").url).toBe(
      "https://openrouter.ai/api/v1/chat/completions",
    );
    expect(
      buildUpstreamTarget({ kind: "custom", baseUrl: "https://api.groq.com/openai/v1/" }, "chat/completions", "gk").url,
    ).toBe("https://api.groq.com/openai/v1/chat/completions");
  });

  it("uses a deployment-scoped url + api-key header for azure", () => {
    const t = buildUpstreamTarget(
      { kind: "azure", azureResource: "res", azureDeployment: "dep", azureApiVersion: "2024-10-21" },
      "chat/completions",
      "az",
    );
    expect(t.url).toBe("https://res.openai.azure.com/openai/deployments/dep/chat/completions?api-version=2024-10-21");
    expect(t.headers["api-key"]).toBe("az");
    expect(t.headers.authorization).toBeUndefined();
  });

  it("omits auth when there is no provider key (local endpoints)", () => {
    const t = buildUpstreamTarget({ kind: "custom", baseUrl: "http://localhost:11434/v1" }, "chat/completions", null);
    expect(t.headers.authorization).toBeUndefined();
  });
});

describe("presets", () => {
  it("all preset base URLs are http(s)", () => {
    for (const url of Object.values(PRESETS)) expect(/^https?:\/\//.test(url)).toBe(true);
  });
  it("detects local endpoints", () => {
    expect(isLocalBaseUrl("http://localhost:11434/v1")).toBe(true);
    expect(isLocalBaseUrl("http://127.0.0.1:8000/v1")).toBe(true);
    expect(isLocalBaseUrl("https://api.groq.com/openai/v1")).toBe(false);
  });
});
