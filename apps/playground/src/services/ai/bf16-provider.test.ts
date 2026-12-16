import { describe, it, expect, vi, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { getProviderAdapter, getAllProviders } from "./provider-registry";
import { fetchLiveModelsForAccount, clearCachedDiscoveredModels } from "./model-discovery";
import type { ProviderError } from "./types";

const BF16_BASE = "https://api.bf16.ai/v1";
const TEST_KEY = "sk-bf16-test-key";

function sseResponse(chunks: string[]): Response {
  const body = chunks.map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function runChat(model: string): Promise<{ text?: string; error?: ProviderError }> {
  return new Promise((resolve) => {
    getProviderAdapter("bf16").streamChat([{ role: "user", content: "ping" }], model, TEST_KEY, {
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

describe("AI Copilot - bf16.ai provider", () => {
  it("is a named catalog entry pinned to api.bf16.ai", () => {
    const def = getAllProviders().find((p) => p.id === "bf16");
    expect(def).toBeDefined();
    expect(def?.label).toBe("bf16.ai");
    expect(def?.defaultBaseUrl).toBe(BF16_BASE);
    expect(def?.supportsCustomBaseUrl).toBe(false);
    expect(def?.models.find((m) => m.recommended)?.id).toBe("deepseek/deepseek-v4.1-flash-uncensored");
    expect(def?.models.some((m) => m.id === "qwen/qwen4-35b-a3b-uncensored")).toBe(true);
    expect(def?.models.some((m) => m.id === "zai-org/glm-5.3-uncensored")).toBe(true);
    expect(getProviderAdapter("bf16").providerId).toBe("bf16");
  });

  it("streams chat completions from the exact bf16.ai host with a Bearer key", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(sseResponse(["po", "ng"]));

    const result = await runChat("");
    expect(result.error).toBeUndefined();
    expect(result.text).toBe("pong");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).host).toBe("api.bf16.ai");
    expect(url).toBe(`${BF16_BASE}/chat/completions`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TEST_KEY}`);
    // OpenRouter attribution headers are not sent to bf16.ai
    expect((init.headers as Record<string, string>)["X-Title"]).toBeUndefined();
    expect((init.headers as Record<string, string>)["HTTP-Referer"]).toBeUndefined();
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("deepseek/deepseek-v4.1-flash-uncensored");
    expect(body.stream).toBe(true);
  });

  it("discovers live models from GET /v1/models with 1M context metadata", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        object: "list",
        data: [
          {
            id: "deepseek/deepseek-v4.1-flash-uncensored",
            object: "model",
            name: "DeepSeek V4.1 Flash 1214 (Uncensored)",
            context_length: 1048576,
            context_window: 1048576
          },
          {
            id: "qwen/qwen4-35b-a3b-uncensored",
            object: "model",
            name: "Qwen4 35B-A3B (Uncensored)",
            context_length: 1048576,
            context_window: 1048576
          },
          {
            id: "zai-org/glm-5.3-uncensored",
            object: "model",
            name: "GLM-5.3 Flagship (Uncensored)",
            context_length: 1048576,
            context_window: 1048576
          }
        ]
      })
    } as Response);

    const live = await fetchLiveModelsForAccount(
      { id: "acc_test_bf16_provider", providerId: "bf16", label: "bf16.ai Test", apiKey: TEST_KEY, createdAt: Date.now() },
      { force: true }
    );

    expect(live.source).toBe("live");
    expect(live.models.map((m) => m.id)).toEqual([
      "deepseek/deepseek-v4.1-flash-uncensored",
      "qwen/qwen4-35b-a3b-uncensored",
      "zai-org/glm-5.3-uncensored"
    ]);
    expect(live.models.every((m) => m.contextWindow === 1048576)).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${BF16_BASE}/models`,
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
      // Stand in for api.bf16.ai with a local server that redirects to another origin
      return realFetch(url.replace("https://api.bf16.ai", originBase), init);
    });

    try {
      await runChat("deepseek/deepseek-v4.1-flash-uncensored");
    } finally {
      await new Promise((r) => origin.close(r));
      await new Promise((r) => foreign.close(r));
    }

    expect(requested).toEqual([`${BF16_BASE}/chat/completions`]);
    expect(seenByForeignHost).toHaveLength(1);
    expect(seenByForeignHost[0]).toBeUndefined();
  });
});
