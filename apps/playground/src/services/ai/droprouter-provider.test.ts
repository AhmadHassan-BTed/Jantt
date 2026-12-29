import { describe, it, expect, vi, afterEach } from "vitest";
import { getProviderAdapter, getAllProviders } from "./provider-registry";
import { fetchLiveModelsForAccount, clearCachedDiscoveredModels } from "./model-discovery";
import type { ProviderError } from "./types";

const DROPROUTER_BASE = "https://droprouter.com/v1";
const TEST_KEY = "droprouter-test-key";

function runChat(model: string): Promise<{ text?: string; error?: ProviderError }> {
  return new Promise((resolve) => {
    getProviderAdapter("droprouter").streamChat([{ role: "user", content: "ping" }], model, TEST_KEY, {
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

describe("AI Copilot - DropRouter provider", () => {
  it("is a named catalog entry pinned to droprouter.com", () => {
    const def = getAllProviders().find((p) => p.id === "droprouter");
    expect(def?.label).toBe("DropRouter");
    expect(def?.defaultBaseUrl).toBe(DROPROUTER_BASE);
    expect(def?.supportsCustomBaseUrl).toBe(false);
    expect(def?.models.find((m) => m.recommended)?.id).toBe("deepseek-v4.1-flash");
    expect(getProviderAdapter("droprouter").providerId).toBe("droprouter");
  });

  it("streams chat completions from droprouter.com with a Bearer key", async () => {
    const body =
      ["po", "ng"].map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("") +
      "data: [DONE]\n\n";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }));

    expect(await runChat("")).toEqual({ text: "pong" });

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${DROPROUTER_BASE}/chat/completions`);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(headers["HTTP-Referer"]).toBeUndefined();
    expect(JSON.parse(String(init.body)).model).toBe("deepseek-v4.1-flash");
  });

  it("reports a rejected key as an auth error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: "Use a DropRouter API key." } }), { status: 401 })
    );
    expect((await runChat("deepseek-v4.1-flash")).error?.code).toBe("AUTH");
  });

  it("keeps only chat models from the live list", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        object: "list",
        data: [
          { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", type: "chat", context_length: 128000 },
          { id: "nano-banana", name: "Nano Banana", type: "image" },
          { id: "seedance-2.5", name: "Seedance 2.5", type: "video" },
          { id: "bge-m3", name: "BGE M3", kind: "embedding" }
        ]
      })
    } as Response);

    const live = await fetchLiveModelsForAccount(
      { id: "acc_test_droprouter", providerId: "droprouter", label: "DropRouter Test", apiKey: TEST_KEY, createdAt: Date.now() },
      { force: true }
    );

    expect(live.source).toBe("live");
    expect(live.models.map((m) => m.id)).toEqual(["deepseek-v4.1-flash"]);
    expect(live.models[0].contextWindow).toBe(128000);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${DROPROUTER_BASE}/models`,
      expect.objectContaining({ method: "GET", headers: { Authorization: `Bearer ${TEST_KEY}` } })
    );
  });
});
