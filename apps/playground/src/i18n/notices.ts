import type { Notice } from "../notices";
import type { MessageKey, MessageParams } from "./index";

export type Translator = (key: MessageKey, params?: MessageParams) => string;

export function translateNotice(value: Notice, t: Translator): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(item => translateNotice(item, t)).join("");
  const params = value.params && Object.fromEntries(
    Object.entries(value.params).map(([key, detail]) => [key, typeof detail === "number" ? detail : translateNotice(detail, t)])
  );
  return t(value.key, params);
}
