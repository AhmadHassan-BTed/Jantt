// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n/I18nProvider";
import { PROVIDER_CATALOG } from "../../services/ai/provider-registry";
import type { CopilotConfig, ProviderAccount } from "../../services/ai/types";
import { CopilotSetup } from "./CopilotSetup";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const typedUrl = "https://other-gateway.example/v1";
const config = {
  providerId: "openai-compatible",
  apiKey: "",
  modelId: "",
  customBaseUrl: "",
  proxyUrl: "",
  temperature: 0.2
} as CopilotConfig;
const onAddAccount = vi.fn((data: Omit<ProviderAccount, "id" | "createdAt">) => ({ ...data, id: "new", createdAt: 1 }));
const onUpdateAccount = vi.fn();
const onSaveConfig = vi.fn();
let host: HTMLDivElement;
let root: Root;

const render = (accounts: ProviderAccount[] = []) =>
  act(async () => {
    root.render(
      <I18nProvider>
        <CopilotSetup
          config={config}
          providers={Object.values(PROVIDER_CATALOG)}
          accounts={accounts}
          onAddAccount={onAddAccount}
          onUpdateAccount={onUpdateAccount}
          onSaveConfig={onSaveConfig}
        />
      </I18nProvider>
    );
  });

const type = (id: string, value: string) =>
  act(async () => {
    const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const chooseProvider = async (label: string) => {
  await act(async () => host.querySelector<HTMLButtonElement>(".copilot-dropdown-trigger")!.click());
  const option = [...host.querySelectorAll<HTMLButtonElement>("[role='option']")].find(
    (o) => o.querySelector(".copilot-dropdown-item-label")?.textContent === label
  )!;
  await act(async () => option.click());
};

const save = () =>
  act(async () => {
    host.querySelector<HTMLButtonElement>(".copilot-save-btn")!.click();
  });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("drops a typed base URL when a new account switches to a provider with a fixed one", async () => {
  await render();
  await type("copilot-base-url", typedUrl);
  await chooseProvider("AIGROW");
  expect(host.querySelector("#copilot-base-url")).toBeNull();
  await type("copilot-api-key", "aigrow-test-key");
  await save();
  expect(onAddAccount).toHaveBeenCalledWith(expect.objectContaining({ providerId: "aigrow", customBaseUrl: "" }));
  expect(onSaveConfig).toHaveBeenCalledWith(expect.objectContaining({ providerId: "aigrow", customBaseUrl: "" }));
});

it("drops the saved base URL when an existing account switches to a provider with a fixed one", async () => {
  await render([
    { id: "a", providerId: "openai-compatible", label: "Other", apiKey: "other-key", customBaseUrl: typedUrl, createdAt: 1 }
  ]);
  await chooseProvider("AIGROW");
  await type("copilot-api-key", "aigrow-test-key");
  await save();
  expect(onUpdateAccount).toHaveBeenCalledWith("a", expect.objectContaining({ providerId: "aigrow", customBaseUrl: "" }));
});

it("keeps a typed base URL for a provider that supports one", async () => {
  await render();
  await type("copilot-base-url", typedUrl);
  await type("copilot-api-key", "other-key");
  await save();
  expect(onAddAccount).toHaveBeenCalledWith(
    expect.objectContaining({ providerId: "openai-compatible", customBaseUrl: typedUrl })
  );
});

it("requires a fresh key and endpoint when switching between editable providers", async () => {
  await render();
  await type("copilot-base-url", typedUrl);
  await type("copilot-api-key", "previous-test-key");
  await chooseProvider("Flatkey");
  const key = host.querySelector<HTMLInputElement>("#copilot-api-key")!;
  const url = host.querySelector<HTMLInputElement>("#copilot-base-url")!;
  expect(key.value).toBe("");
  expect(url.value).toBe("");
  await save();
  expect(onAddAccount).not.toHaveBeenCalled();
  await type("copilot-api-key", "flatkey-test-key");
  await chooseProvider("Flatkey");
  expect(key.value).toBe("flatkey-test-key");
});

it("clears previous credentials and pins the endpoint when switching to Voight", async () => {
  await render();
  await type("copilot-base-url", typedUrl);
  await type("copilot-api-key", "previous-test-key");
  await chooseProvider("Voight");
  expect(host.querySelector("#copilot-base-url")).toBeNull();
  const key = host.querySelector<HTMLInputElement>("#copilot-api-key")!;
  expect(key.value).toBe("");
  expect(key.placeholder).toBe("vk_...");
  await type("copilot-api-key", "vk_test-key");
  await save();
  expect(onAddAccount).toHaveBeenCalledWith(expect.objectContaining({ providerId: "voight", customBaseUrl: "" }));
  expect(onSaveConfig).toHaveBeenCalledWith(expect.objectContaining({ providerId: "voight", customBaseUrl: "" }));
});

it("clears previous credentials and pins the endpoint when switching to QuickSilver Pro", async () => {
  await render();
  await type("copilot-base-url", typedUrl);
  await type("copilot-api-key", "previous-test-key");
  await chooseProvider("QuickSilver Pro");
  expect(host.querySelector("#copilot-base-url")).toBeNull();
  const key = host.querySelector<HTMLInputElement>("#copilot-api-key")!;
  expect(key.value).toBe("");
  expect(key.placeholder).toBe("API key from QuickSilver Pro...");
  await type("copilot-api-key", "quicksilverpro-test-key");
  await save();
  expect(onAddAccount).toHaveBeenCalledWith(expect.objectContaining({ providerId: "quicksilverpro", customBaseUrl: "" }));
  expect(onSaveConfig).toHaveBeenCalledWith(expect.objectContaining({ providerId: "quicksilverpro", customBaseUrl: "" }));
});
