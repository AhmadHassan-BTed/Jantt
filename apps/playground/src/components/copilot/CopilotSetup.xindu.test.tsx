// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n/I18nProvider";
import { getAllProviders } from "../../services/ai/provider-registry";
import type { CopilotConfig } from "../../services/ai/types";
import { CopilotSetup } from "./CopilotSetup";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("CopilotSetup - Xindu provider integration", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("renders Xindu in the provider dropdown with a direct https://xindu.xyz API key link", () => {
    const baseConfig: CopilotConfig = {
      providerId: "gemini",
      apiKey: "",
      modelId: "gemini-2.5-flash",
      temperature: 0.2
    };
    const onAddAccount = vi.fn((data) => ({
      ...data,
      id: "acc_xindu_1",
      createdAt: Date.now()
    }));
    const onSaveConfig = vi.fn();

    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <CopilotSetup
            config={baseConfig}
            providers={getAllProviders()}
            accounts={[]}
            onAddAccount={onAddAccount}
            onSaveConfig={onSaveConfig}
          />
        </I18nProvider>
      );
    });

    const dropdownTrigger = container.querySelector<HTMLButtonElement>(".copilot-dropdown-trigger");
    expect(dropdownTrigger).not.toBeNull();
    act(() => dropdownTrigger!.click());

    const options = Array.from(container.querySelectorAll<HTMLButtonElement>(".copilot-dropdown-item"));
    const xinduOption = options.find((btn) =>
      btn.querySelector(".copilot-dropdown-item-label")?.textContent === "Xindu"
    );
    expect(xinduOption).toBeDefined();
    expect(xinduOption?.textContent).toContain("OpenAI-compatible multi-model gateway via Xindu");

    act(() => xinduOption!.click());

    const keyInput = container.querySelector<HTMLInputElement>("#copilot-api-key");
    expect(keyInput?.placeholder).toBe("sk-...");

    const getKeyLink = container.querySelector<HTMLAnchorElement>(".copilot-form-hint a");
    expect(getKeyLink).not.toBeNull();
    expect(getKeyLink?.getAttribute("href")).toBe("https://xindu.xyz");
    expect(getKeyLink?.getAttribute("target")).toBe("_blank");
    expect(getKeyLink?.getAttribute("rel")).toBe("noreferrer");
    expect(getKeyLink?.textContent).toContain("Get Xindu API Key");

    const baseUrlInput = container.querySelector<HTMLInputElement>("#copilot-base-url");
    expect(baseUrlInput?.placeholder).toBe("https://xindu.xyz/v1");
  });
});
