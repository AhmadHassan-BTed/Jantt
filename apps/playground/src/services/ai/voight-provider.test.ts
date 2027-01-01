import { describe, it, expect, vi, afterEach } from "vitest";
import { getProviderAdapter, getAllProviders } from "./provider-registry";
import { fetchLiveModelsForAccount, clearCachedDiscoveredModels } from "./model-discovery";
import type { ProviderError } from "./types";

const VOIGHT_BASE = "https://gateway.voight.xyz/v1";
const TEST_KEY = "vk_test-key";

function runChat(model: string): Promise<{ text?: string; error?: ProviderError }> {
  return new Promise((resolve) => {
    getProviderAdapter("voight").streamChat([{ role: "user", content: "ping" }], model, TEST_KEY, {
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

describe("AI Copilot - Voight provider", () => {
  it("is a named catalog entry pinned to gateway.voight.xyz", () => {
    const def = getAllProviders().find((p) => p.id === "voight");
    expect(def?.label).toBe("Voight");
    expect(def?.defaultBaseUrl).toBe(VOIGHT_BASE);
    expect(def?.supportsCustomBaseUrl).toBe(false);
    expect(def?.models.find((m) => m.recommended)?.id).toBe("qwen/qwen4-35b-a3b");
    expect(getProviderAdapter("voight").providerId).toBe("voight");
  });

  it("streams chat completions with a Bearer key and skips keep-alive comments", async () => {
    const body =
      ": keep-alive\n\n" +
      ["po", "ng"].map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("") +
      "data: [DONE]\n\n";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }));

    expect(await runChat("")).toEqual({ text: "pong" });

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${VOIGHT_BASE}/chat/completions`);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(headers["HTTP-Referer"]).toBeUndefined();
    expect(JSON.parse(String(init.body)).model).toBe("qwen/qwen4-35b-a3b");
  });

  it("reports a rejected key as an auth error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: "Invalid API key." } }), { status: 401 })
    );
    expect((await runChat("qwen/qwen4-35b-a3b")).error?.code).toBe("AUTH");
  });

  it("reads names and limits from the live model list", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        object: "list",
        data: [
          {
            id: "qwen/qwen4-35b-a3b",
            name: "Qwen4 35B-A3B",
            context_length: 131072,
            top_provider: { context_length: 131072, max_completion_tokens: 8192 }
          }
        ]
      })
    } as Response);

    const live = await fetchLiveModelsForAccount(
      { id: "acc_test_voight", providerId: "voight", label: "Voight Test", apiKey: TEST_KEY, createdAt: Date.now() },
      { force: true }
    );

    expect(live.source).toBe("live");
    expect(live.models).toEqual([
      expect.objectContaining({ id: "qwen/qwen4-35b-a3b", label: "Qwen4 35B-A3B", contextWindow: 131072, outputLimit: 8192 })
    ]);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${VOIGHT_BASE}/models`,
      expect.objectContaining({ method: "GET", headers: { Authorization: `Bearer ${TEST_KEY}` } })
    );
  });
});
