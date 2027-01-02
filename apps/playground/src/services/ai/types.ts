import type { Notice, NoticeDetail } from "../../notices";
import type { JanttData } from "@jantt/core";

export type ProviderId =
  | "gemini"
  | "openai"
  | "anthropic"
  | "groq"
  | "deepseek"
  | "openrouter"
  | "aimlapi"
  | "mistral"
  | "xai"
  | "atlascloud"
  | "opendesign-go"
  | "worldrouter"
  | "atlara"
  | "aigrow"
  | "bf16"
  | "martllm"
  | "flatkey"
  | "trustedrouter"
  | "xindu"
  | "droprouter"
  | "voight"
  | "quicksilverpro"
  | "ollama"
  | "openai-compatible";

export interface ModelDefinition {
  id: string;
  label: string;
  contextWindow: number;
  outputLimit: number;
  supportsStreaming: boolean;
  recommended?: boolean;
}

export interface ProviderDefinition {
  id: ProviderId;
  label: string;
  description: string;
  defaultBaseUrl: string;
  supportsCustomBaseUrl: boolean;
  corsNote?: string;
  models: ModelDefinition[];
}

export interface ProviderAccount {
  id: string;
  providerId: ProviderId;
  label: string;
  apiKey: string;
  customBaseUrl?: string;
  proxyUrl?: string;
  selectedModelId?: string;
  isExplicit?: boolean;
  createdAt: number;
}

export interface PlanDiff {
  tasksAdded: string[];
  tasksRemoved: string[];
  tasksModified: Array<{
    id: string;
    label: string;
    changedFields: string[];
    dateChanges?: NoticeDetail[];
  }>;
  metaChanged: string[];
  categoriesChanged: boolean;
  peopleChanged: boolean;
  notesChanged: boolean;
  summary: NoticeDetail[];
}

export interface PendingPlanChange {
  plan: JanttData;
  diff: PlanDiff;
  messageId: string;
}

export interface CopilotMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
  diff?: PlanDiff | null;
  applied?: boolean;
  extractedPlan?: JanttData | null;
  previousPlan?: JanttData | null;
  validationErrors?: string[];
  isStreaming?: boolean;
  stopped?: boolean;
  fallbackContent?: NoticeDetail;
  error?: Notice;
}

export interface ProviderError {
  code: "AUTH" | "RATE_LIMIT" | "NETWORK" | "CORS" | "CONTEXT_TOO_LONG" | "UNKNOWN";
  message: Notice;
  retryAfterMs?: number;
}

export interface StreamCallbacks {
  onToken: (token: string) => void;
  onDone: (fullText: string) => void;
  onError: (error: ProviderError) => void;
}

export interface StreamChatOptions {
  baseUrl?: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface ProviderAdapter {
  readonly providerId: ProviderId;
  streamChat(
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
    model: string,
    apiKey: string,
    callbacks: StreamCallbacks,
    options?: StreamChatOptions
  ): AbortController;
}

export interface CopilotConfig {
  activeAccountId?: string;
  providerId: ProviderId;
  apiKey: string;
  modelId: string;
  customBaseUrl?: string;
  proxyUrl?: string;
  temperature: number;
}
