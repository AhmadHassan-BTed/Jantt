import { describe, it, expect, vi, afterEach } from "vitest";
import { getProviderAdapter, getAllProviders } from "./provider-registry";
import { fetchLiveModelsForAccount, clearCachedDiscoveredModels } from "./model-discovery";
import type { ProviderError } from "./types";

const QUICKSILVERPRO_BASE = "https://api.quicksilverpro.io/v1";
const TEST_KEY = "quicksilverpro-test-key";

function runChat(model: string): Promise<{ text?: string; error?: ProviderError }> {
  return new Promise((resolve) => {
    getProviderAdapter("quicksilverpro").streamChat([{ role: "user", content: "ping" }], model, TEST_KEY, {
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

describe("AI Copilot - QuickSilver Pro provider", () => {
  it("is a named catalog entry pinned to api.quicksilverpro.io", () => {
    const def = getAllProviders().find((p) => p.id === "quicksilverpro");
    expect(def?.label).toBe("QuickSilver Pro");
    expect(def?.defaultBaseUrl).toBe(QUICKSILVERPRO_BASE);
    expect(def?.supportsCustomBaseUrl).toBe(false);
    expect(def?.models.find((m) => m.recommended)?.id).toBe("deepseek-v4.1-flash-1214");
    expect(getProviderAdapter("quicksilverpro").providerId).toBe("quicksilverpro");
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
    expect(url).toBe(`${QUICKSILVERPRO_BASE}/chat/completions`);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(headers["HTTP-Referer"]).toBeUndefined();
    expect(JSON.parse(String(init.body)).model).toBe("deepseek-v4.1-flash-1214");
  });

  it("reports a rejected key as an auth error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: "Invalid API key." } }), { status: 401 })
    );
    expect((await runChat("deepseek-v4.1-flash-1214")).error?.code).toBe("AUTH");
  });

  it("lists only the models that serve chat completions", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        object: "list",
        data: [
          { id: "deepseek-v4.1-flash-1214", context_length: 1048576, supported_apis: ["chat.completions", "responses"] },
          { id: "jev-1.13", context_length: 32768, supported_apis: ["systemone"] },
          { id: "flux.2-pro", supported_apis: ["images.generations"] },
          { id: "qwen3-asr", supported_apis: ["audio.transcriptions"] }
        ]
      })
    } as Response);

    const live = await fetchLiveModelsForAccount(
      { id: "acc_test_quicksilverpro", providerId: "quicksilverpro", label: "QuickSilver Pro Test", apiKey: TEST_KEY, createdAt: Date.now() },
      { force: true }
    );

    expect(live.source).toBe("live");
    expect(live.models).toEqual([
      expect.objectContaining({ id: "deepseek-v4.1-flash-1214", label: "DeepSeek V4.1 Flash 1214", contextWindow: 1048576, recommended: true })
    ]);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${QUICKSILVERPRO_BASE}/models`,
      expect.objectContaining({ method: "GET", headers: { Authorization: `Bearer ${TEST_KEY}` } })
    );
  });
});
