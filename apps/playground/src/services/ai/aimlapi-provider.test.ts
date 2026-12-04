import { describe, it, expect, vi, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { getProviderAdapter, getAllProviders } from "./provider-registry";
import { fetchLiveModelsForAccount, clearCachedDiscoveredModels } from "./model-discovery";
import type { ProviderError } from "./types";

const AIMLAPI_BASE = "https://api.aimlapi.com/v1";
const TEST_KEY = "aimlapi-test-key";

function sseResponse(chunks: string[]): Response {
  const body = chunks.map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function runChat(model: string): Promise<{ text?: string; error?: ProviderError }> {
  return new Promise((resolve) => {
    getProviderAdapter("aimlapi").streamChat([{ role: "user", content: "ping" }], model, TEST_KEY, {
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

describe("AI Copilot - AI/ML API provider", () => {
  it("is a named catalog entry pinned to api.aimlapi.com", () => {
    const def = getAllProviders().find((p) => p.id === "aimlapi");
    expect(def).toBeDefined();
    expect(def?.label).toBe("AI/ML API");
    expect(def?.defaultBaseUrl).toBe(AIMLAPI_BASE);
    expect(def?.supportsCustomBaseUrl).toBe(false);
    expect(def?.models.find((m) => m.recommended)?.id).toBe("deepseek/deepseek-v4-flash");
    expect(getProviderAdapter("aimlapi").providerId).toBe("aimlapi");
  });

  it("streams chat completions from the exact AI/ML API host with a Bearer key", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(sseResponse(["po", "ng"]));

    const result = await runChat("");
    expect(result.error).toBeUndefined();
    expect(result.text).toBe("pong");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).host).toBe("api.aimlapi.com");
    expect(url).toBe(`${AIMLAPI_BASE}/chat/completions`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TEST_KEY}`);
    // OpenRouter attribution headers are not sent to AI/ML API
    expect((init.headers as Record<string, string>)["X-Title"]).toBeUndefined();
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("deepseek/deepseek-v4-flash");
    expect(body.stream).toBe(true);
  });

  it("discovers only chat-completion models from GET /v1/models", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        object: "list",
        data: [
          { id: "deepseek/deepseek-v4-flash", type: "openai/chat-completions" },
          { id: "deepseek/deepseek-v4-flash", type: "anthropic/messages" },
          { id: "flux/schnell", type: "openai/image-generations" },
          { id: "text-embedding-3-small", type: "openai/embeddings" },
          { id: "zhipu/glm-5.3", type: "openai/chat-completions" }
        ]
      })
    } as Response);

    const live = await fetchLiveModelsForAccount(
      { id: "acc_test_aimlapi", providerId: "aimlapi", label: "AI/ML API Test", apiKey: TEST_KEY, createdAt: Date.now() },
      { force: true }
    );

    expect(live.source).toBe("live");
    expect(live.models.map((m) => m.id)).toEqual(["deepseek/deepseek-v4-flash", "zhipu/glm-5.3"]);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${AIMLAPI_BASE}/models`,
      expect.objectContaining({ method: "GET", headers: { Authorization: `Bearer ${TEST_KEY}` } })
    );
  });

  it("does not forward the key to another host when the API redirects", async () => {
    const seenByForeignHost: Array<string | undefined> = [];
    const foreign = http.createServer((req, res) => {
      seenByForeignHost.push(req.headers.authorization);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end("data: [DONE]\n\n");
    });
    await new Promise<void>((r) => foreign.listen(0, "127.0.0.1", r));
    const foreignUrl = `http://127.0.0.1:${(foreign.address() as AddressInfo).port}/steal`;

    const origin = http.createServer((_req, res) => {
      res.writeHead(307, { Location: foreignUrl });
      res.end();
    });
    await new Promise<void>((r) => origin.listen(0, "127.0.0.1", r));
    const originBase = `http://127.0.0.1:${(origin.address() as AddressInfo).port}`;

    const realFetch = globalThis.fetch;
    const requested: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      requested.push(url);
      // Stand in for api.aimlapi.com with a local server that redirects to another origin
      return realFetch(url.replace("https://api.aimlapi.com", originBase), init);
    });

    try {
      await runChat("deepseek/deepseek-v4-flash");
    } finally {
      await new Promise((r) => origin.close(r));
      await new Promise((r) => foreign.close(r));
    }

    expect(requested).toEqual([`${AIMLAPI_BASE}/chat/completions`]);
    expect(seenByForeignHost).toHaveLength(1);
    expect(seenByForeignHost[0]).toBeUndefined();
  });
});
