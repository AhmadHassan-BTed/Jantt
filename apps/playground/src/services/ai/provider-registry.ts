import type { ProviderAdapter, ProviderDefinition, ProviderId, ModelDefinition } from "./types";
import { GeminiProviderAdapter } from "./providers/gemini";
import { OpenAiCompatibleAdapter } from "./providers/openai-compatible";
import { AnthropicProviderAdapter } from "./providers/anthropic";
import { getCustomModels } from "./storage";

export const PROVIDER_CATALOG: Record<ProviderId, ProviderDefinition> = {
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    description: "Fast, generous free tier and 1M+ token context via Google AI Studio",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "gemini-2.5-pro",
        label: "Gemini 2.5 Pro",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "gemini-2.0-flash",
        label: "Gemini 2.0 Flash",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "gemini-2.0-flash-lite",
        label: "Gemini 2.0 Flash Lite",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "gemini-1.5-pro",
        label: "Gemini 1.5 Pro",
        contextWindow: 2097152,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "gemini-1.5-flash",
        label: "Gemini 1.5 Flash",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    description: "Industry-standard GPT-4o, GPT-4.1, and reasoning models via OpenAI Platform",
    defaultBaseUrl: "https://api.openai.com",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "gpt-4o",
        label: "GPT-4o",
        contextWindow: 128000,
        outputLimit: 16384,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "gpt-4o-mini",
        label: "GPT-4o Mini",
        contextWindow: 128000,
        outputLimit: 16384,
        supportsStreaming: true
      },
      {
        id: "gpt-4.1",
        label: "GPT-4.1",
        contextWindow: 128000,
        outputLimit: 16384,
        supportsStreaming: true
      },
      {
        id: "o4-mini",
        label: "o4-mini",
        contextWindow: 128000,
        outputLimit: 16384,
        supportsStreaming: true
      },
      {
        id: "o3-mini",
        label: "o3-mini",
        contextWindow: 200000,
        outputLimit: 100000,
        supportsStreaming: true
      },
      {
        id: "o1",
        label: "o1",
        contextWindow: 200000,
        outputLimit: 100000,
        supportsStreaming: true
      }
    ]
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic Claude",
    description: "State-of-the-art reasoning (requires CORS proxy or OpenRouter for browsers)",
    defaultBaseUrl: "https://api.anthropic.com",
    supportsCustomBaseUrl: true,
    corsNote: "Anthropic restricts direct browser CORS requests. Use a CORS proxy or OpenRouter.",
    models: [
      {
        id: "claude-3-7-sonnet-20250219",
        label: "Claude 3.7 Sonnet",
        contextWindow: 200000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "claude-3-5-sonnet-20241022",
        label: "Claude 3.5 Sonnet",
        contextWindow: 200000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "claude-3-5-haiku-20241022",
        label: "Claude 3.5 Haiku",
        contextWindow: 200000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "claude-3-opus-20240229",
        label: "Claude 3 Opus",
        contextWindow: 200000,
        outputLimit: 4096,
        supportsStreaming: true
      }
    ]
  },
  groq: {
    id: "groq",
    label: "Groq",
    description: "Ultra-fast LPU inference with generous free rate limits",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "llama-3.3-70b-versatile",
        label: "Llama 3.3 70B Versatile",
        contextWindow: 131072,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "deepseek-r1-distill-llama-70b",
        label: "DeepSeek R1 Distill 70B",
        contextWindow: 131072,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "llama-3.1-8b-instant",
        label: "Llama 3.1 8B Instant",
        contextWindow: 131072,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "mixtral-8x7b-32768",
        label: "Mixtral 8x7B",
        contextWindow: 32768,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "gemma2-9b-it",
        label: "Gemma 2 9B",
        contextWindow: 8192,
        outputLimit: 4096,
        supportsStreaming: true
      }
    ]
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    description: "Frontier reasoning and code capability at industry-lowest pricing",
    defaultBaseUrl: "https://api.deepseek.com",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "deepseek-chat",
        label: "DeepSeek V3 (Chat)",
        contextWindow: 64000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "deepseek-reasoner",
        label: "DeepSeek R1 (Reasoner)",
        contextWindow: 64000,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    description: "Unified aggregator for 200+ models with native browser CORS support",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "anthropic/claude-3.7-sonnet",
        label: "Claude 3.7 Sonnet (OpenRouter)",
        contextWindow: 200000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "google/gemini-2.5-flash",
        label: "Gemini 2.5 Flash (OpenRouter)",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "deepseek/deepseek-r1",
        label: "DeepSeek R1 (OpenRouter)",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "meta-llama/llama-3.3-70b-instruct",
        label: "Llama 3.3 70B Instruct",
        contextWindow: 131072,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "qwen/qwen-2.5-coder-32b-instruct",
        label: "Qwen 2.5 Coder 32B Instruct",
        contextWindow: 32768,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "mistralai/mistral-large-2411",
        label: "Mistral Large 2411",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  aimlapi: {
    id: "aimlapi",
    label: "AI/ML API",
    description: "OpenAI-compatible multi-model gateway via AI/ML API",
    defaultBaseUrl: "https://api.aimlapi.com/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "deepseek/deepseek-v4-flash",
        label: "DeepSeek V4 Flash",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "openai/gpt-5-5",
        label: "GPT-5.5",
        contextWindow: 1050000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "anthropic/claude-sonnet-5-5",
        label: "Claude Sonnet 5.5",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "google/gemini-3.5-flash",
        label: "Gemini 3.5 Flash",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "zhipu/glm-5.3",
        label: "GLM 5.3",
        contextWindow: 1024000,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  mistral: {
    id: "mistral",
    label: "Mistral AI",
    description: "Open and commercial European frontier models for code and reasoning",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "mistral-large-latest",
        label: "Mistral Large Latest",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "codestral-latest",
        label: "Codestral Latest",
        contextWindow: 256000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "mistral-small-latest",
        label: "Mistral Small Latest",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "pixtral-12b-2409",
        label: "Pixtral 12B",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  xai: {
    id: "xai",
    label: "xAI (Grok)",
    description: "Frontier reasoning and real-time knowledge models by xAI",
    defaultBaseUrl: "https://api.x.ai/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "grok-2-latest",
        label: "Grok 2 Latest",
        contextWindow: 131072,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "grok-2-vision-latest",
        label: "Grok 2 Vision Latest",
        contextWindow: 32768,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "grok-beta",
        label: "Grok Beta",
        contextWindow: 131072,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  atlascloud: {
    id: "atlascloud",
    label: "Atlas Cloud",
    description: "OpenAI-compatible multi-model gateway via Atlas Cloud",
    defaultBaseUrl: "https://api.atlascloud.ai/v1",
    supportsCustomBaseUrl: true,
    models: [
      {
        id: "deepseek-ai/deepseek-v4-flash",
        label: "DeepSeek V4 Flash",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "deepseek-ai/deepseek-v4-pro",
        label: "DeepSeek V4 Pro",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "moonshotai/kimi-k3",
        label: "Kimi K3",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "zai-org/glm-5.2",
        label: "GLM 5.2",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "qwen/qwen3.5-397b-a17b",
        label: "Qwen 3.5 397B A17B",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  "opendesign-go": {
    id: "opendesign-go",
    label: "OpenDesign Go",
    description: "OpenAI-compatible multi-model gateway via OpenDesign Go",
    defaultBaseUrl: "https://amr-link.open-design.ai/v1",
    supportsCustomBaseUrl: true,
    models: [
      {
        id: "deepseek-v4.1-flash",
        label: "DeepSeek V4.1 Flash",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "deepseek-v4-pro",
        label: "DeepSeek V4 Pro",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "glm-5.3-flash",
        label: "GLM 5.3 Flash",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "kimi-k2.7-code",
        label: "Kimi K2.7 Code",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "minimax-m3.1-flash",
        label: "MiniMax M3.1 Flash",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  worldrouter: {
    id: "worldrouter",
    label: "WorldRouter",
    description: "OpenAI-compatible multi-model gateway via WorldRouter",
    defaultBaseUrl: "https://inference-api.worldrouter.ai/v1",
    supportsCustomBaseUrl: true,
    models: [
      {
        id: "claude-sonnet-4-6:value-lite",
        label: "Claude Sonnet 4.6",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "deepseek-v4-flash",
        label: "DeepSeek V4 Flash",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "deepseek-v4-pro",
        label: "DeepSeek V4 Pro",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "glm-5.3",
        label: "GLM 5.3",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  atlara: {
    id: "atlara",
    label: "Atlara",
    description: "Local-first, OpenAI-compatible AI API via Atlara",
    defaultBaseUrl: "https://api.atlara.ai/v1",
    supportsCustomBaseUrl: true,
    models: [
      {
        id: "DeepSeek-V4.1-Flash",
        label: "DeepSeek V4.1 Flash",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "GLM-5.3",
        label: "GLM 5.3",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "qwen/qwen3.8-27b",
        label: "Qwen 3.8 27B",
        contextWindow: 256000,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  aigrow: {
    id: "aigrow",
    label: "AIGROW",
    description: "OpenAI-compatible multi-model gateway via AIGROW",
    defaultBaseUrl: "https://aigrow.gg/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "claude-haiku-5.5",
        label: "Claude Haiku 5.5",
        contextWindow: 1000000,
        outputLimit: 128000,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "claude-opus-5.6",
        label: "Claude Opus 5.6",
        contextWindow: 1000000,
        outputLimit: 128000,
        supportsStreaming: true
      },
      {
        id: "claude-sonnet-5.6",
        label: "Claude Sonnet 5.6",
        contextWindow: 1000000,
        outputLimit: 128000,
        supportsStreaming: true
      },
      {
        id: "claude-sonnet-5.5",
        label: "Claude Sonnet 5.5",
        contextWindow: 1000000,
        outputLimit: 128000,
        supportsStreaming: true
      },
      {
        id: "gpt-6.1-sol",
        label: "GPT-6.1 Sol",
        contextWindow: 1050000,
        outputLimit: 128000,
        supportsStreaming: true
      },
      {
        id: "gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        contextWindow: 1048576,
        outputLimit: 65536,
        supportsStreaming: true
      },
      {
        id: "glm-5.4",
        label: "GLM-5.4",
        contextWindow: 1000000,
        outputLimit: 131072,
        supportsStreaming: true
      }
    ]
  },
  bf16: {
    id: "bf16",
    label: "bf16.ai",
    description: "OpenAI-compatible multi-model gateway via bf16.ai",
    defaultBaseUrl: "https://api.bf16.ai/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "deepseek/deepseek-v4.1-flash-uncensored",
        label: "DeepSeek V4.1 Flash (Uncensored)",
        contextWindow: 1048576,
        outputLimit: 131072,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "qwen/qwen4-35b-a3b-uncensored",
        label: "Qwen4 35B-A3B (Uncensored)",
        contextWindow: 1048576,
        outputLimit: 131072,
        supportsStreaming: true
      },
      {
        id: "zai-org/glm-5.3-uncensored",
        label: "GLM-5.3 (Uncensored)",
        contextWindow: 1048576,
        outputLimit: 131072,
        supportsStreaming: true
      },
      {
        id: "moonshotai/kimi-k3.1-pro-uncensored",
        label: "Kimi K3.1 Pro (Uncensored)",
        contextWindow: 1048576,
        outputLimit: 131072,
        supportsStreaming: true
      },
      {
        id: "bf16/auto",
        label: "BF16 Auto (Smart Router)",
        contextWindow: 1048576,
        outputLimit: 131072,
        supportsStreaming: true
      }
    ]
  },
  martllm: {
    id: "martllm",
    label: "MartLLM",
    description: "OpenAI-compatible multi-model API via MartLLM",
    defaultBaseUrl: "https://api.martllm.com/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "deepseek/deepseek-v4-flash",
        label: "DeepSeek V4 Flash",
        contextWindow: 1000000,
        outputLimit: 128000,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "deepseek/deepseek-v4-pro",
        label: "DeepSeek V4 Pro",
        contextWindow: 1000000,
        outputLimit: 128000,
        supportsStreaming: true
      },
      {
        id: "z-ai/glm-5.3",
        label: "GLM 5.3",
        contextWindow: 1000000,
        outputLimit: 131072,
        supportsStreaming: true
      },
      {
        id: "qwen/qwen3-coder-next",
        label: "Qwen3 Coder Next",
        contextWindow: 256000,
        outputLimit: 16000,
        supportsStreaming: true
      }
    ]
  },
  flatkey: {
    id: "flatkey",
    label: "Flatkey",
    description: "OpenAI-compatible multi-model gateway via Flatkey",
    defaultBaseUrl: "https://router.flatkey.ai/v1",
    supportsCustomBaseUrl: true,
    models: [
      {
        id: "deepseek-v4-1-flash-1214",
        label: "DeepSeek V4.1 Flash",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "glm-5.3",
        label: "GLM 5.3",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "qwen3.8-max",
        label: "Qwen 3.8 Max",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "qwen3.8-flash",
        label: "Qwen 3.8 Flash",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  trustedrouter: {
    id: "trustedrouter",
    label: "TrustedRouter",
    description: "OpenAI-compatible multi-model gateway via TrustedRouter",
    defaultBaseUrl: "https://api.trustedrouter.com/v1",
    supportsCustomBaseUrl: true,
    models: [
      {
        id: "deepseek/deepseek-v4-flash",
        label: "DeepSeek V4 Flash",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "google/gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "z-ai/glm-5.4",
        label: "GLM 5.4",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "moonshotai/kimi-k3.1-pro",
        label: "Kimi K3.1 Pro",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "x-ai/grok-4.7",
        label: "Grok 4.7",
        contextWindow: 500000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "minimax/minimax-m4",
        label: "MiniMax M4",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "mistralai/mistral-large-4",
        label: "Mistral Large 4",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  xindu: {
    id: "xindu",
    label: "Xindu",
    description: "OpenAI-compatible multi-model gateway via Xindu",
    defaultBaseUrl: "https://xindu.xyz/v1",
    supportsCustomBaseUrl: true,
    models: [
      {
        id: "deepseek-v3.2",
        label: "DeepSeek V3.2",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "gpt-5.4",
        label: "GPT-5.4",
        contextWindow: 128000,
        outputLimit: 16384,
        supportsStreaming: true
      },
      {
        id: "gpt-5.4-mini",
        label: "GPT-5.4 Mini",
        contextWindow: 128000,
        outputLimit: 16384,
        supportsStreaming: true
      },
      {
        id: "claude-sonnet-4-6",
        label: "Claude Sonnet 4.6",
        contextWindow: 200000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "claude-opus-4-6",
        label: "Claude Opus 4.6",
        contextWindow: 200000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "gemini-2.5-pro",
        label: "Gemini 2.5 Pro",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  droprouter: {
    id: "droprouter",
    label: "DropRouter",
    description: "OpenAI-compatible multi-model gateway via DropRouter",
    defaultBaseUrl: "https://droprouter.com/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "deepseek-v4.1-flash",
        label: "DeepSeek V4.1 Flash",
        contextWindow: 1048576,
        outputLimit: 128000,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "glm-5.4",
        label: "GLM-5.4",
        contextWindow: 1048576,
        outputLimit: 128000,
        supportsStreaming: true
      },
      {
        id: "kimi-k3.2-flash",
        label: "Kimi K3.2 Flash",
        contextWindow: 1048576,
        outputLimit: 128000,
        supportsStreaming: true
      },
      {
        id: "claude-haiku-5-5",
        label: "Claude Haiku 5.5",
        contextWindow: 1000000,
        outputLimit: 128000,
        supportsStreaming: true
      },
      {
        id: "claude-sonnet-5-6",
        label: "Claude Sonnet 5.6",
        contextWindow: 1000000,
        outputLimit: 128000,
        supportsStreaming: true
      }
    ]
  },
  voight: {
    id: "voight",
    label: "Voight",
    description: "OpenAI-compatible multi-model gateway via Voight",
    defaultBaseUrl: "https://gateway.voight.xyz/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "qwen/qwen4-35b-a3b",
        label: "Qwen4 35B-A3B",
        contextWindow: 131072,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "qwen/qwen3.8-27b",
        label: "Qwen 3.8 27B",
        contextWindow: 131072,
        outputLimit: 16384,
        supportsStreaming: true
      },
      {
        id: "z-ai/glm-5.3-flash",
        label: "GLM-5.3 Flash",
        contextWindow: 1000000,
        outputLimit: 32768,
        supportsStreaming: true
      },
      {
        id: "google/gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash-Lite",
        contextWindow: 1048576,
        outputLimit: 32768,
        supportsStreaming: true
      }
    ]
  },
  quicksilverpro: {
    id: "quicksilverpro",
    label: "QuickSilver Pro",
    description: "OpenAI-compatible multi-model gateway via QuickSilver Pro",
    defaultBaseUrl: "https://api.quicksilverpro.io/v1",
    supportsCustomBaseUrl: false,
    models: [
      {
        id: "deepseek-v4.1-flash-1214",
        label: "DeepSeek V4.1 Flash 1214",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "glm-5.4",
        label: "GLM-5.4",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "qwen4-max",
        label: "Qwen4 Max",
        contextWindow: 1000000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "kimi-k3.1-pro",
        label: "Kimi K3.1 Pro",
        contextWindow: 1048576,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  },
  ollama: {
    id: "ollama",
    label: "Local Ollama",
    description: "Run private, offline models directly on your machine without API keys",
    defaultBaseUrl: "http://localhost:11434/v1",
    supportsCustomBaseUrl: true,
    models: [
      {
        id: "llama3.3",
        label: "Llama 3.3",
        contextWindow: 131072,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "qwen2.5-coder",
        label: "Qwen 2.5 Coder",
        contextWindow: 32768,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "deepseek-r1",
        label: "DeepSeek R1",
        contextWindow: 64000,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "mistral",
        label: "Mistral",
        contextWindow: 32768,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "phi4",
        label: "Phi-4",
        contextWindow: 16384,
        outputLimit: 4096,
        supportsStreaming: true
      }
    ]
  },
  "openai-compatible": {
    id: "openai-compatible",
    label: "Custom / Self-Hosted",
    description: "Any OpenAI-compatible gateway: vLLM, LM Studio, Together, or self-hosted endpoint",
    defaultBaseUrl: "http://localhost:8000/v1",
    supportsCustomBaseUrl: true,
    models: [
      {
        id: "custom",
        label: "Custom Model",
        contextWindow: 128000,
        outputLimit: 8192,
        supportsStreaming: true,
        recommended: true
      },
      {
        id: "llama-3.3-70b-versatile",
        label: "Llama 3.3 70B",
        contextWindow: 131072,
        outputLimit: 8192,
        supportsStreaming: true
      },
      {
        id: "qwen2.5-coder-32b",
        label: "Qwen 2.5 Coder 32B",
        contextWindow: 32768,
        outputLimit: 8192,
        supportsStreaming: true
      }
    ]
  }
};

const adapters: Record<ProviderId, ProviderAdapter> = {
  gemini: new GeminiProviderAdapter(),
  openai: new OpenAiCompatibleAdapter("openai", "https://api.openai.com/v1"),
  anthropic: new AnthropicProviderAdapter(),
  groq: new OpenAiCompatibleAdapter("groq", "https://api.groq.com/openai/v1"),
  deepseek: new OpenAiCompatibleAdapter("deepseek", "https://api.deepseek.com"),
  openrouter: new OpenAiCompatibleAdapter("openrouter", "https://openrouter.ai/api/v1"),
  aimlapi: new OpenAiCompatibleAdapter("aimlapi", "https://api.aimlapi.com/v1"),
  mistral: new OpenAiCompatibleAdapter("mistral", "https://api.mistral.ai/v1"),
  xai: new OpenAiCompatibleAdapter("xai", "https://api.x.ai/v1"),
  atlascloud: new OpenAiCompatibleAdapter("atlascloud", "https://api.atlascloud.ai/v1"),
  "opendesign-go": new OpenAiCompatibleAdapter("opendesign-go", "https://amr-link.open-design.ai/v1"),
  worldrouter: new OpenAiCompatibleAdapter("worldrouter", "https://inference-api.worldrouter.ai/v1"),
  atlara: new OpenAiCompatibleAdapter("atlara", "https://api.atlara.ai/v1"),
  aigrow: new OpenAiCompatibleAdapter("aigrow", "https://aigrow.gg/v1"),
  bf16: new OpenAiCompatibleAdapter("bf16", "https://api.bf16.ai/v1"),
  martllm: new OpenAiCompatibleAdapter("martllm", "https://api.martllm.com/v1"),
  flatkey: new OpenAiCompatibleAdapter("flatkey", "https://router.flatkey.ai/v1"),
  trustedrouter: new OpenAiCompatibleAdapter("trustedrouter", "https://api.trustedrouter.com/v1"),
  xindu: new OpenAiCompatibleAdapter("xindu", "https://xindu.xyz/v1"),
  droprouter: new OpenAiCompatibleAdapter("droprouter", "https://droprouter.com/v1"),
  voight: new OpenAiCompatibleAdapter("voight", "https://gateway.voight.xyz/v1"),
  quicksilverpro: new OpenAiCompatibleAdapter("quicksilverpro", "https://api.quicksilverpro.io/v1"),
  ollama: new OpenAiCompatibleAdapter("ollama", "http://localhost:11434/v1"),
  "openai-compatible": new OpenAiCompatibleAdapter("openai-compatible")
};

export function getProviderAdapter(providerId: ProviderId): ProviderAdapter {
  return adapters[providerId] || adapters.gemini;
}

export function getAllProviders(): ProviderDefinition[] {
  return Object.values(PROVIDER_CATALOG);
}

export function getModelsForProvider(providerId: ProviderId): ModelDefinition[] {
  const baseModels = PROVIDER_CATALOG[providerId]?.models || PROVIDER_CATALOG.gemini.models;
  const customModelIds = getCustomModels(providerId);

  if (customModelIds.length === 0) {
    return baseModels;
  }

  const customDefs: ModelDefinition[] = customModelIds
    .filter((id) => !baseModels.some((m) => m.id === id))
    .map((id) => ({
      id,
      label: `${id} (Custom)`,
      contextWindow: 128000,
      outputLimit: 8192,
      supportsStreaming: true
    }));

  return [...baseModels, ...customDefs];
}
