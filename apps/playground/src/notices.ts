import type { MessageKey } from "./i18n";

export interface NoticeDetail {
  key: MessageKey;
  params?: Record<string, Notice | number>;
}

export type Notice = string | NoticeDetail | Notice[];

export function notice(key: MessageKey, params?: NoticeDetail["params"]): NoticeDetail {
  return { key, params };
}

export class AppIssue extends Error {
  constructor(public readonly detail: NoticeDetail) {
    super(detail.key);
    this.name = "AppIssue";
  }
}

export function errorNotice(error: unknown, fallback: Notice = ""): Notice {
  if (error instanceof AppIssue) return error.detail;
  if (error instanceof Error) return error.message || fallback;
  return typeof error === "string" && error ? error : fallback;
}
