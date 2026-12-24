import { describe, it, expect, vi, afterEach } from "vitest";
import { getProviderAdapter, getAllProviders } from "./provider-registry";
import { fetchLiveModelsForAccount, clearCachedDiscoveredModels } from "./model-discovery";
import type { ProviderError } from "./types";

const MARTLLM_BASE = "https://api.martllm.com/v1";
const TEST_KEY = "sk-martllm-test-key";

function sseResponse(chunks: string[]): Response {
  const body = chunks.map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function runChat(model: string): Promise<{ text?: string; error?: ProviderError }> {
  return new Promise((resolve) => {
    getProviderAdapter("martllm").streamChat([{ role: "user", content: "ping" }], model, TEST_KEY, {
      onToken: () => {},
      onDone: (text) => resolve({ text }),
      onError: (error) => resolve({ error })
    });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  clearCachedDiscoveredModels();
});

describe("AI Copilot - MartLLM provider", () => {
  it("is a named catalog entry pinned to api.martllm.com", () => {
    const def = getAllProviders().find((p) => p.id === "martllm");
    expect(def).toBeDefined();
    expect(def?.label).toBe("MartLLM");
    expect(def?.defaultBaseUrl).toBe(MARTLLM_BASE);
    expect(def?.supportsCustomBaseUrl).toBe(false);
    expect(def?.models.find((m) => m.recommended)?.id).toBe("deepseek/deepseek-v4-flash");
    expect(getProviderAdapter("martllm").providerId).toBe("martllm");
  });

  it("streams chat completions from api.martllm.com with a Bearer key", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(sseResponse(["po", "ng"]));

    const result = await runChat("");
    expect(result.error).toBeUndefined();
    expect(result.text).toBe("pong");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${MARTLLM_BASE}/chat/completions`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TEST_KEY}`);
    expect((init.headers as Record<string, string>)["X-Title"]).toBeUndefined();
    expect((init.headers as Record<string, string>)["HTTP-Referer"]).toBeUndefined();
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("deepseek/deepseek-v4-flash");
    expect(body.stream).toBe(true);
  });

  it("discovers live chat models from GET /v1/models and skips other types", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        object: "list",
        data: [
          { id: "deepseek/deepseek-v4-flash", object: "model", type: "chat", display_name: "DeepSeek V4 Flash", context_length: 1000000 },
          { id: "z-ai/glm-5.3", object: "model", type: "chat", display_name: "GLM 5.3", context_length: 1000000 },
          { id: "example/video-model", object: "model", type: "video", display_name: "Video model" }
        ]
      })
    } as Response);

    const live = await fetchLiveModelsForAccount(
      { id: "acc_test_martllm", providerId: "martllm", label: "MartLLM Test", apiKey: TEST_KEY, createdAt: Date.now() },
      { force: true }
    );

    expect(live.source).toBe("live");
    expect(live.models.map((m) => m.id)).toEqual(["deepseek/deepseek-v4-flash", "z-ai/glm-5.3"]);
    expect(live.models[0].label).toBe("DeepSeek V4 Flash");
    expect(live.models[0].contextWindow).toBe(1000000);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${MARTLLM_BASE}/models`,
      expect.objectContaining({ method: "GET", headers: { Authorization: `Bearer ${TEST_KEY}` } })
    );
  });
});
