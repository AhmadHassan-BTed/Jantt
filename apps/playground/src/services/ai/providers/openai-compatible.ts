import { trimEndpoint } from "../endpoint";
import type { ProviderAdapter, ProviderError, ProviderId, StreamCallbacks, StreamChatOptions } from "../types";
import { notice } from "../../../notices";

export function resolveChatCompletionsEndpoint(rawBaseUrl: string): string {
  const clean = trimEndpoint(rawBaseUrl);
  if (clean.endsWith("/chat/completions")) return clean;
  if (clean.endsWith("/models")) {
    return `${clean.slice(0, -"/models".length)}/chat/completions`;
  }
  if (/\/v\d+$/i.test(clean)) {
    return `${clean}/chat/completions`;
  }
  return `${clean}/v1/chat/completions`;
}

export function extractOpenAiPayloadError(payload: unknown): ProviderError | null {
  if (!payload || typeof payload !== "object") return null;
  const rec = payload as Record<string, unknown>;
  const choices = Array.isArray(rec.choices) ? rec.choices : [];
  const firstChoice = choices[0] && typeof choices[0] === "object" ? (choices[0] as Record<string, unknown>) : undefined;
  const rawErr = rec.error !== null && rec.error !== undefined ? rec.error : firstChoice?.error;
  if (rawErr === null || rawErr === undefined) return null;

  let detail = "";
  let statusNum: number | undefined;
  let errorTag = "";

  if (typeof rawErr === "string") {
    detail = rawErr.trim();
    if (!detail) return null;
  } else if (typeof rawErr === "object") {
    const errObj = rawErr as Record<string, unknown>;
    const msg = typeof errObj.message === "string" ? errObj.message.trim() : "";
    const errType = typeof errObj.type === "string" ? errObj.type.trim() : "";
    const rawCode = errObj.code ?? errObj.status;
    if (typeof rawCode === "number" && Number.isFinite(rawCode)) {
      statusNum = rawCode;
    } else if (typeof rawCode === "string" && rawCode.trim()) {
      const parsedNum = Number(rawCode.trim());
      if (Number.isInteger(parsedNum) && parsedNum >= 100 && parsedNum <= 599) {
        statusNum = parsedNum;
      } else {
        errorTag = rawCode.trim();
      }
    }
    if (errType) {
      errorTag = errorTag ? `${errorTag} ${errType}` : errType;
    }
    detail = msg || errType || (typeof rawCode === "string" ? rawCode.trim() : "");
    if (!detail && statusNum === undefined) return null;
    if (!detail) detail = `HTTP ${statusNum}`;
  } else {
    return null;
  }

  const classifier = `${errorTag} ${detail}`;
  if (
    statusNum === 401 ||
    statusNum === 403 ||
    /(?:auth|invalid[_ -]?api[_ -]?key|unauthorized|forbidden|permission[_ -]?denied)/i.test(classifier)
  ) {
    return {
      code: "AUTH",
      message: notice("services.ai.openai.authFailed", {
        status: statusNum ?? 401,
        detail: detail || notice("services.ai.invalidKey")
      })
    };
  }

  if (
    statusNum === 429 ||
    /(?:rate[_ -]?limit|too[_ -]?many[_ -]?requests|insufficient[_ -]?quota|quota[_ -]?exceeded)/i.test(classifier)
  ) {
    return {
      code: "RATE_LIMIT",
      message: notice("services.ai.openai.rateLimit", {
        detail: detail || notice("services.ai.tooManyRequests")
      })
    };
  }

  if (
    statusNum === 413 ||
    /(?:context[_ -]?length|context[_ -]?window|maximum context length|tokens? limit|prompt is too long)/i.test(classifier)
  ) {
    return {
      code: "CONTEXT_TOO_LONG",
      message: notice("services.ai.openai.requestFailed", {
        status: statusNum ?? 400,
        detail
      })
    };
  }

  return {
    code: "UNKNOWN",
    message: notice("services.ai.openai.requestFailed", {
      status: statusNum ?? 200,
      detail
    })
  };
}

export class OpenAiCompatibleAdapter implements ProviderAdapter {
  constructor(readonly providerId: ProviderId, readonly defaultEndpoint?: string) {}

  streamChat(
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
    model: string,
    apiKey: string,
    callbacks: StreamCallbacks,
    options?: StreamChatOptions
  ): AbortController {
    const controller = new AbortController();

    void (async () => {
      try {
        const cleanKey = apiKey.trim();
        const isLocalEndpoint =
          this.providerId === "ollama" ||
          options?.baseUrl?.includes("localhost") ||
          options?.baseUrl?.includes("127.0.0.1");

        if (!cleanKey && !isLocalEndpoint) {
          callbacks.onError({
            code: "AUTH",
            message: notice("services.ai.openai.keyMissing", { provider: this.providerId.toUpperCase() })
          });
          return;
        }

        let baseUrl = options?.baseUrl?.trim() || this.defaultEndpoint;
        if (!baseUrl) {
          if (this.providerId === "openai") baseUrl = "https://api.openai.com/v1";
          else if (this.providerId === "groq") baseUrl = "https://api.groq.com/openai/v1";
          else if (this.providerId === "deepseek") baseUrl = "https://api.deepseek.com";
          else if (this.providerId === "openrouter") baseUrl = "https://openrouter.ai/api/v1";
          else if (this.providerId === "aimlapi") baseUrl = "https://api.aimlapi.com/v1";
          else if (this.providerId === "mistral") baseUrl = "https://api.mistral.ai/v1";
          else if (this.providerId === "xai") baseUrl = "https://api.x.ai/v1";
          else if (this.providerId === "atlascloud") baseUrl = "https://api.atlascloud.ai/v1";
          else if (this.providerId === "opendesign-go") baseUrl = "https://amr-link.open-design.ai/v1";
          else if (this.providerId === "worldrouter") baseUrl = "https://inference-api.worldrouter.ai/v1";
          else if (this.providerId === "atlara") baseUrl = "https://api.atlara.ai/v1";
          else if (this.providerId === "aigrow") baseUrl = "https://aigrow.gg/v1";
          else if (this.providerId === "bf16") baseUrl = "https://api.bf16.ai/v1";
          else if (this.providerId === "martllm") baseUrl = "https://api.martllm.com/v1";
          else if (this.providerId === "flatkey") baseUrl = "https://router.flatkey.ai/v1";
          else if (this.providerId === "trustedrouter") baseUrl = "https://api.trustedrouter.com/v1";
          else if (this.providerId === "xindu") baseUrl = "https://xindu.xyz/v1";
          else if (this.providerId === "droprouter") baseUrl = "https://droprouter.com/v1";
          else if (this.providerId === "voight") baseUrl = "https://gateway.voight.xyz/v1";
          else if (this.providerId === "quicksilverpro") baseUrl = "https://api.quicksilverpro.io/v1";
          else if (this.providerId === "ollama") baseUrl = "http://localhost:11434/v1";
          else {
            callbacks.onError({
              code: "NETWORK",
              message: notice("services.ai.openai.baseUrlRequired")
            });
            return;
          }
        }

        const endpoint = resolveChatCompletionsEndpoint(baseUrl);

        const headers: Record<string, string> = {
          "Content-Type": "application/json"
        };
        if (cleanKey) {
          headers.Authorization = `Bearer ${cleanKey}`;
        }
        if (this.providerId === "openrouter") {
          headers["HTTP-Referer"] = typeof window !== "undefined" ? window.location.origin : "https://jantt.dev";
          headers["X-Title"] = "Jantt AI Copilot";
        }

        const requestBody = {
          model:
            model ||
            (this.providerId === "openai"
              ? "gpt-4o"
              : this.providerId === "aimlapi"
              ? "deepseek/deepseek-v4-flash"
              : this.providerId === "atlascloud"
              ? "deepseek-ai/deepseek-v4-flash"
              : this.providerId === "opendesign-go"
              ? "deepseek-v4.1-flash"
              : this.providerId === "worldrouter"
              ? "claude-sonnet-4-6:value-lite"
              : this.providerId === "atlara"
              ? "DeepSeek-V4.1-Flash"
              : this.providerId === "aigrow"
              ? "claude-haiku-5.5"
              : this.providerId === "bf16"
              ? "deepseek/deepseek-v4.1-flash-uncensored"
              : this.providerId === "martllm"
              ? "deepseek/deepseek-v4-flash"
              : this.providerId === "flatkey"
              ? "deepseek-v4-1-flash-1214"
              : this.providerId === "trustedrouter"
              ? "deepseek/deepseek-v4-flash"
              : this.providerId === "xindu"
              ? "deepseek-v3.2"
              : this.providerId === "droprouter"
              ? "deepseek-v4.1-flash"
              : this.providerId === "voight"
              ? "qwen/qwen4-35b-a3b"
              : this.providerId === "quicksilverpro"
              ? "deepseek-v4.1-flash-1214"
              : "llama-3.3-70b-versatile"),
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          temperature: options?.temperature ?? 0.2,
          stream: true
        };

        const response = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(requestBody),
          signal: controller.signal
        });

        if (!response.ok) {
          let errorDetail = "";
          try {
            const errJson = await response.json();
            errorDetail = errJson?.error?.message || response.statusText;
          } catch {
            errorDetail = await response.text();
          }

          if (response.status === 401 || response.status === 403) {
            callbacks.onError({
              code: "AUTH",
              message: notice("services.ai.openai.authFailed", { status: response.status, detail: errorDetail || notice("services.ai.invalidKey") })
            });
            return;
          }

          if (response.status === 429) {
            callbacks.onError({
              code: "RATE_LIMIT",
              message: notice("services.ai.openai.rateLimit", { detail: errorDetail || notice("services.ai.tooManyRequests") })
            });
            return;
          }

          callbacks.onError({
            code: "UNKNOWN",
            message: notice("services.ai.openai.requestFailed", { status: response.status, detail: errorDetail || response.statusText })
          });
          return;
        }

        if (!response.body) {
          callbacks.onError({ code: "NETWORK", message: notice("services.ai.openai.emptyStream") });
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let rawNonSseBody = "";
        let sawSseFrame = false;
        let accumulatedFullText = "";

        const processLine = (line: string): ProviderError | null => {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) return null;

          sawSseFrame = true;
          const jsonStr = trimmed.slice(5).trim();
          if (!jsonStr || jsonStr === "[DONE]") return null;

          try {
            const data = JSON.parse(jsonStr);
            const payloadError = extractOpenAiPayloadError(data);
            if (payloadError) {
              return payloadError;
            }
            const textChunk = data?.choices?.[0]?.delta?.content;
            if (typeof textChunk === "string" && textChunk.length > 0) {
              accumulatedFullText += textChunk;
              callbacks.onToken(textChunk);
            }
          } catch {
            // Ignore partial frames
          }
          return null;
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const decoded = decoder.decode(value, { stream: true });
          if (!sawSseFrame && rawNonSseBody.length < 262_144) {
            rawNonSseBody += decoded;
          }
          buffer += decoded;
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const streamErr = processLine(line);
            if (streamErr) {
              void reader.cancel().catch(() => {});
              callbacks.onError(streamErr);
              return;
            }
          }
        }

        const tail = decoder.decode();
        if (tail) {
          if (!sawSseFrame && rawNonSseBody.length < 262_144) {
            rawNonSseBody += tail;
          }
          buffer += tail;
        }

        if (buffer.trim()) {
          for (const line of buffer.split("\n")) {
            const streamErr = processLine(line);
            if (streamErr) {
              callbacks.onError(streamErr);
              return;
            }
          }
        }

        if (!sawSseFrame && rawNonSseBody.trim()) {
          try {
            const parsed = JSON.parse(rawNonSseBody.trim());
            const payloadError = extractOpenAiPayloadError(parsed);
            if (payloadError) {
              callbacks.onError(payloadError);
              return;
            }
            const messageContent =
              parsed?.choices?.[0]?.message?.content ?? parsed?.choices?.[0]?.delta?.content;
            if (typeof messageContent === "string" && messageContent.length > 0) {
              accumulatedFullText += messageContent;
              callbacks.onToken(messageContent);
            }
          } catch {
            // Non-JSON non-SSE body falls through to onDone
          }
        }

        callbacks.onDone(accumulatedFullText);
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        const errorMsg = err instanceof Error ? err.message : String(err);
        if (errorMsg.includes("Failed to fetch") || errorMsg.includes("NetworkError")) {
          callbacks.onError({
            code: "NETWORK",
            message: notice("services.ai.openai.connectFailed", { baseUrl: options?.baseUrl || "OpenAI" })
          });
          return;
        }
        callbacks.onError({
          code: "UNKNOWN",
          message: errorMsg || notice("services.ai.openai.unexpected")
        });
      }
    })();

    return controller;
  }
}
