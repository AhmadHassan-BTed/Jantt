import { describe, it, expect, vi, afterEach } from "vitest";
import { getProviderAdapter, getAllProviders } from "./provider-registry";
import { fetchLiveModelsForAccount, clearCachedDiscoveredModels } from "./model-discovery";
import type { ProviderError } from "./types";

const WAFER_BASE = "https://pass.wafer.ai/v1";
const TEST_KEY = "wafer-test-key";

function runChat(model: string): Promise<{ text?: string; error?: ProviderError }> {
  return new Promise((resolve) => {
    getProviderAdapter("wafer").streamChat([{ role: "user", content: "ping" }], model, TEST_KEY, {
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

describe("AI Copilot - Wafer provider", () => {
  it("is a named catalog entry pinned to pass.wafer.ai", () => {
    const def = getAllProviders().find((p) => p.id === "wafer");
    expect(def?.label).toBe("Wafer");
    expect(def?.defaultBaseUrl).toBe(WAFER_BASE);
    expect(def?.supportsCustomBaseUrl).toBe(false);
    expect(def?.models.find((m) => m.recommended)?.id).toBe("DeepSeek-V4.1-Flash");
    expect(getProviderAdapter("wafer").providerId).toBe("wafer");
  });

  it("streams chat completions with a Bearer key and skips frames that carry no text", async () => {
    const frame = (delta: Record<string, string>) =>
      `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`;
    const body =
      frame({ role: "assistant", content: "" }) +
      frame({ content: "po" }) +
      frame({ content: "ng" }) +
      `data: ${JSON.stringify({
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 }
      })}\n\n` +
      "data: [DONE]\n\n";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }));

    expect(await runChat("")).toEqual({ text: "pong" });

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${WAFER_BASE}/chat/completions`);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(headers["HTTP-Referer"]).toBeUndefined();
    expect(JSON.parse(String(init.body)).model).toBe("DeepSeek-V4.1-Flash");
  });

  it("reports a rejected key as an auth error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { message: "Invalid or revoked API key.", type: "authentication_error", param: null, code: "invalid_api_key" }
        }),
        { status: 401 }
      )
    );
    expect((await runChat("DeepSeek-V4.1-Flash")).error?.code).toBe("AUTH");
  });

  it("lists every live model and keeps the starter limits the live list does not carry", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        object: "list",
        data: [
          { id: "GLM-5.4", object: "model", created: 1798739148, owned_by: "wafer", max_model_len: 1048576 },
          { id: "DeepSeek-V4.1-Flash", object: "model", created: 1798739148, owned_by: "wafer", max_model_len: 1048576 }
        ]
      })
    } as Response);

    const live = await fetchLiveModelsForAccount(
      { id: "acc_test_wafer", providerId: "wafer", label: "Wafer Test", apiKey: TEST_KEY, createdAt: Date.now() },
      { force: true }
    );

    expect(live.source).toBe("live");
    expect(live.models).toEqual([
      expect.objectContaining({ id: "GLM-5.4", label: "GLM-5.4", contextWindow: 128000, outputLimit: 8192 }),
      expect.objectContaining({
        id: "DeepSeek-V4.1-Flash",
        label: "DeepSeek V4.1 Flash",
        contextWindow: 1048576,
        outputLimit: 65536,
        recommended: true
      })
    ]);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${WAFER_BASE}/models`,
      expect.objectContaining({ method: "GET", headers: { Authorization: `Bearer ${TEST_KEY}` } })
    );
  });
});
