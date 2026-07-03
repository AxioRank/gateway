import { describe, expect, it } from "vitest";
import { chatCompletionToSse, scanSseText } from "../src/http/sse";

describe("chatCompletionToSse", () => {
  it("emits a content delta, a finish chunk, usage, and [DONE]", () => {
    const frames = chatCompletionToSse({
      id: "c1",
      model: "m",
      choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 2 },
    });
    expect(frames.at(-1)).toBe("data: [DONE]\n\n");
    const first = JSON.parse(frames[0]!.replace(/^data: /, ""));
    expect(first.choices[0].delta.content).toBe("hello");
    const usageFrame = JSON.parse(frames[2]!.replace(/^data: /, ""));
    expect(usageFrame.usage).toEqual({ prompt_tokens: 1, completion_tokens: 2 });
  });
  it("restores tool_call index for streamed accumulation", () => {
    const frames = chatCompletionToSse({
      id: "c1",
      model: "m",
      choices: [{ index: 0, message: { role: "assistant", content: "", tool_calls: [{ id: "t1", type: "function" }] }, finish_reason: "tool_calls" }],
    });
    const first = JSON.parse(frames[0]!.replace(/^data: /, ""));
    expect(first.choices[0].delta.tool_calls[0].index).toBe(0);
  });
});

describe("scanSseText", () => {
  it("extracts usage and concatenated content", () => {
    const raw = `data: {"choices":[{"delta":{"content":"he"}}]}\n\ndata: {"choices":[{"delta":{"content":"llo"}}]}\n\ndata: {"usage":{"prompt_tokens":3,"completion_tokens":4},"choices":[]}\n\ndata: [DONE]\n\n`;
    const scan = scanSseText(raw);
    expect(scan.text).toBe("hello");
    expect(scan.usage).toEqual({ inputTokens: 3, outputTokens: 4 });
  });
});
