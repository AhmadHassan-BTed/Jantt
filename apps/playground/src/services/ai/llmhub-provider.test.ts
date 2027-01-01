import { afterEach, describe, expect, it, vi } from "vitest";
import { clearCachedDiscoveredModels, fetchLiveModelsForAccount } from "./model-discovery";
import { getAllProviders, getProviderAdapter } from "./provider-registry";

const base = "https://api.llmhub.com.cn/v1";
const key = "test-credential";

afterEach(() => {
  vi.restoreAllMocks();
  clearCachedDiscoveredModels();
});

describe("LLM Hub in AI Copilot", () => {
  it("streams the starter chat model with the selected gateway's key", async () => {
    const preset = getAllProviders().find((entry) => entry.id === "llmhub");
    expect(preset?.defaultBaseUrl).toBe(base);
    expect(preset?.supportsCustomBaseUrl).toBe(false);
    expect(preset?.models.find((entry) => entry.recommended)?.id).toBe("qwen4-max");
    const stream = 'data: {"choices":[{"delta":{"content":"plan"}}]}\n\ndata: [DONE]\n\n';
    const send = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(stream, { headers: { "Content-Type": "text/event-stream" } })
    );
    const answer = await new Promise<string>((resolve, reject) => {
      getProviderAdapter("llmhub").streamChat([{ role: "user", content: "Draft a plan" }], "", key, {
        onToken: () => {},
        onDone: resolve,
        onError: reject
      });
    });
    expect(answer).toBe("plan");
    const [url, init] = send.mock.calls[0];
    expect(url).toBe(base + "/chat/completions");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer " + key);
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: "qwen4-max", stream: true });
  });

  it("keeps only usable chat entries from authenticated model discovery", async () => {
    const list = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
      data: [
        { id: "qwen4-max", supported_endpoint_types: ["openai"] },
        { id: "mixed", supported_endpoint_types: ["openai-response", "openai"] },
        { id: "other", supported_endpoint_types: ["openai-response"] },
        { id: "gemini-3-pro-image", supported_endpoint_types: ["openai"] },
        { id: "gemini-nano-banana-3", supported_endpoint_types: ["openai"] },
        { id: "unknown" }
      ]
    }));
    const result = await fetchLiveModelsForAccount(
      { id: "test-llmhub", providerId: "llmhub", label: "LLM Hub", apiKey: key, createdAt: 1 },
      { force: true }
    );
    expect(list).toHaveBeenCalledWith(base + "/models", expect.objectContaining({
      method: "GET", headers: { Authorization: "Bearer " + key }
    }));
    expect(result.source).toBe("live");
    expect(result.models.map((model) => model.id).sort()).toEqual(["mixed", "qwen4-max"]);
  });
});
