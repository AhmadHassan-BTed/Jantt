import React, { useEffect, useState } from "react";
import { sanitizeCssColor, TASK_COLOR_SWATCHES, toHexColorInputValue } from "@jantt/core";

interface TaskColorPickerProps {
  value: string;
  onChange: (nextColor: string) => void;
  fallbackColor?: string;
  defaultLabel?: string;
  disabled?: boolean;
}

/** Shared compact color picker reusing @jantt/core swatch tokens and CSS classes. */
export const TaskColorPicker: React.FC<TaskColorPickerProps> = ({
  value,
  onChange,
  fallbackColor = "#38BDF8",
  defaultLabel = "Default",
  disabled = false
}) => {
  const activeSafe = sanitizeCssColor(value) || "";
  const [hexDraft, setHexDraft] = useState(activeSafe);

  useEffect(() => {
    setHexDraft(activeSafe);
  }, [activeSafe]);

  const effectiveDefault = sanitizeCssColor(fallbackColor, "#38BDF8");
  const nativeHex = toHexColorInputValue(activeSafe || effectiveDefault, "#38BDF8");

  return (
    <div className="jantt-color-picker-stack">
      <div className="jantt-color-picker-row" role="group" aria-label="Task color options">
        <button
          type="button"
          className={`jantt-color-reset-chip ${activeSafe ? "" : "is-active"}`}
          onClick={() => {
            setHexDraft("");
            onChange("");
          }}
          aria-pressed={!activeSafe}
          disabled={disabled}
          title="Clear custom color and use worksheet default"
        >
          <span className="jantt-color-swatch-dot" style={{ background: effectiveDefault }} />
          <span>{defaultLabel}</span>
        </button>

        <div className="jantt-color-swatches">
          {TASK_COLOR_SWATCHES.map((swatch) => {
            const isActive = activeSafe.toLowerCase() === swatch.hex.toLowerCase();
            return (
              <button
                key={swatch.hex}
                type="button"
                className={`jantt-color-swatch ${isActive ? "is-active" : ""}`}
                style={{ "--swatch": swatch.hex } as React.CSSProperties}
                title={`${swatch.name} (${swatch.hex})`}
                aria-label={swatch.name}
                aria-pressed={isActive}
                disabled={disabled}
                onClick={() => {
                  setHexDraft(swatch.hex);
                  onChange(swatch.hex);
                }}
              />
            );
          })}
        </div>

        <label className="jantt-color-custom-btn" title="Pick custom color">
          <input
            type="color"
            value={nativeHex}
            disabled={disabled}
            aria-label="Custom task color"
            onChange={(e) => {
              const next = e.target.value.toUpperCase();
              setHexDraft(next);
              onChange(next);
            }}
          />
          <span className="jantt-color-custom-icon" aria-hidden="true">+</span>
        </label>

        <input
          type="text"
          className="jantt-color-hex-input"
          value={hexDraft}
          placeholder="None"
          disabled={disabled}
          aria-label="Custom CSS color or hex"
          onChange={(e) => {
            const raw = e.target.value;
            setHexDraft(raw);
            if (!raw.trim()) {
              onChange("");
              return;
            }
            const safe = sanitizeCssColor(raw);
            if (safe) onChange(safe);
          }}
          onBlur={() => setHexDraft(activeSafe)}
        />
      </div>
    </div>
  );
};
