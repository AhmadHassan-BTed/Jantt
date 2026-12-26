import { describe, it, expect, vi, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { translateNotice } from "../../i18n/notices";
import { translateEnglish } from "../../i18n";
import { getProviderAdapter, getAllProviders } from "./provider-registry";
import { fetchLiveModelsForAccount, clearCachedDiscoveredModels } from "./model-discovery";
import { OpenAiCompatibleAdapter, resolveChatCompletionsEndpoint } from "./providers/openai-compatible";
import type { ProviderError } from "./types";

const XINDU_BASE = "https://xindu.xyz/v1";
const TEST_KEY = "sk-xindu-test-key";

function sseResponse(chunks: string[]): Response {
  const body =
    chunks.map((c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join("") +
    "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function runAdapterChat(
  adapter: { streamChat: OpenAiCompatibleAdapter["streamChat"] },
  model: string,
  apiKey = TEST_KEY,
  baseUrl?: string
): Promise<{ text?: string; tokens: string[]; error?: ProviderError }> {
  return new Promise((resolve) => {
    const tokens: string[] = [];
    adapter.streamChat(
      [{ role: "user", content: "ping" }],
      model,
      apiKey,
      {
        onToken: (t) => tokens.push(t),
        onDone: (text) => resolve({ text, tokens }),
        onError: (error) => resolve({ tokens, error })
      },
      baseUrl ? { baseUrl } : undefined
    );
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  clearCachedDiscoveredModels();
});

describe("AI Copilot - Xindu provider", () => {
  it("is a named catalog entry configured for xindu.xyz/v1 with verified starter models", () => {
    const def = getAllProviders().find((p) => p.id === "xindu");
    expect(def).toBeDefined();
    expect(def?.label).toBe("Xindu");
    expect(def?.defaultBaseUrl).toBe(XINDU_BASE);
    expect(def?.supportsCustomBaseUrl).toBe(true);
    expect(def?.models.find((m) => m.recommended)?.id).toBe("deepseek-v3.2");
    expect(def?.models.map((m) => m.id)).toEqual([
      "deepseek-v3.2",
      "gpt-5.4",
      "gpt-5.4-mini",
      "claude-sonnet-4-6",
      "claude-opus-4-6",
      "gemini-2.5-pro",
      "gemini-2.5-flash"
    ]);
    expect(getProviderAdapter("xindu").providerId).toBe("xindu");
  });

  it("streams chat completions from xindu.xyz with Bearer authentication", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(sseResponse(["po", "ng"]));

    const result = await runAdapterChat(getProviderAdapter("xindu"), "");
    expect(result.error).toBeUndefined();
    expect(result.text).toBe("pong");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(new URL(url).host).toBe("xindu.xyz");
    expect(url).toBe(`${XINDU_BASE}/chat/completions`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TEST_KEY}`);
    expect((init.headers as Record<string, string>)["X-Title"]).toBeUndefined();
    expect((init.headers as Record<string, string>)["HTTP-Referer"]).toBeUndefined();
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("deepseek-v3.2");
    expect(body.stream).toBe(true);
  });

  it("discovers live models from GET /v1/models", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => ({
        object: "list",
        data: [
          { id: "deepseek-v3.2", object: "model", context_length: 128000 },
          { id: "gpt-5.4", object: "model", context_length: 128000 },
          { id: "claude-sonnet-4-6", object: "model", context_length: 200000 }
        ]
      })
    } as Response);

    const live = await fetchLiveModelsForAccount(
      { id: "acc_test_xindu_provider", providerId: "xindu", label: "Xindu Test", apiKey: TEST_KEY, createdAt: Date.now() },
      { force: true }
    );

    expect(live.source).toBe("live");
    expect(live.models.map((m) => m.id)).toEqual(["deepseek-v3.2", "gpt-5.4", "claude-sonnet-4-6"]);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${XINDU_BASE}/models`,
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
      return realFetch(url.replace("https://xindu.xyz", originBase), init);
    });

    try {
      await runAdapterChat(getProviderAdapter("xindu"), "deepseek-v3.2");
    } finally {
      await new Promise((r) => origin.close(r));
      await new Promise((r) => foreign.close(r));
    }

    expect(requested).toEqual([`${XINDU_BASE}/chat/completions`]);
    expect(seenByForeignHost).toHaveLength(1);
    expect(seenByForeignHost[0]).toBeUndefined();
  });
});

describe("AI Copilot - OpenAiCompatibleAdapter stream & error hardening", () => {
  it("normalizes custom base URLs across trailing whitespace, /models, and versioned gateways", () => {
    expect(resolveChatCompletionsEndpoint("  https://gateway.example.com/v1/  ")).toBe(
      "https://gateway.example.com/v1/chat/completions"
    );
    expect(resolveChatCompletionsEndpoint("https://gateway.example.com/api/paas/v4")).toBe(
      "https://gateway.example.com/api/paas/v4/chat/completions"
    );
    expect(resolveChatCompletionsEndpoint("https://gateway.example.com/v1/models")).toBe(
      "https://gateway.example.com/v1/chat/completions"
    );
    expect(resolveChatCompletionsEndpoint("https://gateway.example.com")).toBe(
      "https://gateway.example.com/v1/chat/completions"
    );
  });

  it("surfaces mid-stream SSE error frames instead of resolving as an empty reply, while ignoring null error fields", async () => {
    const adapter = new OpenAiCompatibleAdapter("openai-compatible");

    // Benign "error": null on valid SSE chunks must continue streaming normally
    const okStream =
      `data: ${JSON.stringify({ error: null, choices: [{ delta: { content: "hello" } }] })}\n` +
      `data: ${JSON.stringify({ error: null, choices: [{ delta: { content: " world" } }] })}`; // no trailing newline!
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(okStream, { status: 200, headers: { "Content-Type": "text/event-stream" } })
    );

    const okRes = await runAdapterChat(adapter, "custom-model", "sk-any", "https://gateway.example.com/v1");
    expect(okRes.error).toBeUndefined();
    expect(okRes.text).toBe("hello world");

    // Mid-stream SSE error frame must invoke onError with classified code
    const errStream =
      `data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n` +
      `data: ${JSON.stringify({ error: { message: "Upstream rate limit exceeded", code: 429 } })}\n\n`;
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(errStream, { status: 200, headers: { "Content-Type": "text/event-stream" } })
    );

    const errRes = await runAdapterChat(adapter, "custom-model", "sk-any", "https://gateway.example.com/v1");
    expect(errRes.text).toBeUndefined();
    expect(errRes.error?.code).toBe("RATE_LIMIT");
    expect(translateNotice(errRes.error!.message, translateEnglish)).toContain("Upstream rate limit exceeded");
  });

  it("handles HTTP-200 non-SSE JSON error envelopes and non-SSE JSON chat completions", async () => {
    const adapter = new OpenAiCompatibleAdapter("openai-compatible");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { message: "Invalid API key provided", type: "authentication_error" } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const authErr = await runAdapterChat(adapter, "custom-model", "sk-bad", "https://gateway.example.com/v1");
    expect(authErr.text).toBeUndefined();
    expect(authErr.error?.code).toBe("AUTH");
    expect(translateNotice(authErr.error!.message, translateEnglish)).toContain("Invalid API key provided");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ choices: [{ message: { role: "assistant", content: "non-streamed reply" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const jsonOk = await runAdapterChat(adapter, "custom-model", "sk-good", "https://gateway.example.com/v1");
    expect(jsonOk.error).toBeUndefined();
    expect(jsonOk.text).toBe("non-streamed reply");
    expect(jsonOk.tokens).toEqual(["non-streamed reply"]);
  });
});
