import { describe, it, expect, vi, afterEach } from "vitest";
import { getProviderAdapter, getAllProviders } from "./provider-registry";
import { fetchLiveModelsForAccount, clearCachedDiscoveredModels } from "./model-discovery";
import type { ProviderError } from "./types";

const NODECODE_BASE = "https://api.nodecode.ai/v1";
const TEST_KEY = "sk-nc-test-key";

function runChat(model: string): Promise<{ text?: string; error?: ProviderError }> {
  return new Promise((resolve) => {
    getProviderAdapter("nodecode").streamChat([{ role: "user", content: "ping" }], model, TEST_KEY, {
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

describe("AI Copilot - Nodecode provider", () => {
  it("is a named catalog entry pinned to api.nodecode.ai", () => {
    const def = getAllProviders().find((p) => p.id === "nodecode");
    expect(def?.label).toBe("Nodecode");
    expect(def?.defaultBaseUrl).toBe(NODECODE_BASE);
    expect(def?.supportsCustomBaseUrl).toBe(false);
    expect(def?.models.find((m) => m.recommended)?.id).toBe("nodecode-cyber-v1");
    expect(getProviderAdapter("nodecode").providerId).toBe("nodecode");
  });

  it("streams chat completions from api.nodecode.ai with a Bearer key", async () => {
    const body =
      ["po", "ng"].map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("") +
      "data: [DONE]\n\n";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }));

    expect(await runChat("")).toEqual({ text: "pong" });

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${NODECODE_BASE}/chat/completions`);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(headers["HTTP-Referer"]).toBeUndefined();
    expect(JSON.parse(String(init.body)).model).toBe("nodecode-cyber-v1");
  });

  it("reports a rejected key as an auth error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: "Invalid API key" } }), { status: 401 })
    );
    expect((await runChat("nodecode-cyber-v1")).error?.code).toBe("AUTH");
  });

  it("leaves the image model and the classifier out of the live list", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        object: "list",
        data: [
          { id: "nodecode-cyber-v1", name: "Cyber v1 (security model)", kind: "chat", context_length: 1048576 },
          { id: "nodecode-decide-v1", name: "Decide v1 (classifier model)", kind: "chat", context_length: 32768 },
          { id: "nodecode-image-v1", name: "Image v1 (image model)", kind: "image", context_length: null }
        ]
      })
    } as Response);

    const live = await fetchLiveModelsForAccount(
      { id: "acc_test_nodecode", providerId: "nodecode", label: "Nodecode Test", apiKey: TEST_KEY, createdAt: Date.now() },
      { force: true }
    );

    expect(live.source).toBe("live");
    expect(live.models).toEqual([
      expect.objectContaining({ id: "nodecode-cyber-v1", contextWindow: 1048576, outputLimit: 131072 })
    ]);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${NODECODE_BASE}/models`,
      expect.objectContaining({ method: "GET", headers: { Authorization: `Bearer ${TEST_KEY}` } })
    );
  });
});
