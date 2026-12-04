import type { ValidationError } from "@jantt/core";
import { translateEnglish, type Locale, type MessageKey } from "./index";

export function validationMessage(
  issue: ValidationError,
  syntaxError = false,
  locale: Locale = "en",
  t: (key: MessageKey) => string = translateEnglish
): string {
  if (locale === "en") return issue.message;
  return t(syntaxError ? "editor.diagnostics.JSON_SYNTAX" : `editor.diagnostics.${issue.code}`);
}
