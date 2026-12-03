"""
Jantt Interactive Renderer
Renders Jantt timelines inside Jupyter Notebooks, Streamlit apps, or standalone HTML files.
"""

from __future__ import annotations

import html
import json
import math
import numbers
import re
import uuid
import warnings
from pathlib import Path
from typing import Any, Dict, Mapping, Optional, Tuple, Union

from .models import JanttPlan
from .converter import from_dataframe

#: Theme names understood by the Jantt engine (each maps to a ``jantt-theme-<name>`` CSS class).
THEMES = ("light", "dark", "nordic-frost", "cyber-emerald", "midnight-rose", "sunset-crimson", "beenie")

# Names shown in early README examples. They never matched an engine theme, so they always
# rendered with the light defaults; keep accepting them (with a warning) instead of breaking callers.
_LEGACY_THEMES = {"zinc": "light", "slate": "light", "amber": "light"}

_CSS_LENGTH = re.compile(r"^\d+(\.\d+)?(px|%|vh|vw|em|rem)$")
_CDN_VERSION = re.compile(r"^[0-9A-Za-z][0-9A-Za-z.+-]*$")
_CDN_BASE = "https://unpkg.com/@jantt/standalone@{version}/dist/"
_LOCALE_CDN_BASE = "https://unpkg.com/@jantt/core@{version}/dist/locales/"
_DEFAULT_VIEWER_MESSAGES = {
    "pageTitle": "Jantt Timeline",
    "embedRenderError": "Jantt could not render this plan: ",
    "embedLoadError": "Failed to load the Jantt engine from {url}. Check your network connection, proxy, or content security policy.",
}
_PACKAGED_LOCALES_FILE = Path(__file__).with_name("locales.json")


def _normalize_locale_key(value: str) -> str:
    return value.strip().replace("_", "-").lower()


def _monorepo_locale_manifest() -> Optional[Path]:
    parents = Path(__file__).resolve().parents
    if len(parents) <= 3:
        return None
    manifest = parents[3] / "packages" / "core" / "dist" / "locales-manifest.json"
    return manifest if manifest.is_file() else None


def _build_builtin_maps(
    entries: Mapping[str, Dict[str, Any]],
) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    canonical: Dict[str, Dict[str, Any]] = {}
    by_alias: Dict[str, Dict[str, Any]] = {}
    for entry in entries.values():
        if not isinstance(entry, Mapping):
            continue
        locale_id = entry.get("id")
        file_name = entry.get("file")
        if not isinstance(locale_id, str) or not locale_id.strip() or not isinstance(file_name, str) or not file_name.strip():
            continue
        item = dict(entry)
        key = _normalize_locale_key(locale_id)
        canonical[key] = item
        by_alias[key] = item
        for alias in item.get("aliases") or ():
            if isinstance(alias, str) and alias.strip():
                by_alias[_normalize_locale_key(alias)] = item
    return canonical, by_alias


def _load_builtin_locales() -> Tuple[Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    merged: Dict[str, Dict[str, Any]] = {}
    for source in (_PACKAGED_LOCALES_FILE, _monorepo_locale_manifest()):
        if source is None or not source.is_file():
            continue
        data = json.loads(source.read_text(encoding="utf-8"))
        if isinstance(data, Mapping):
            for key, value in data.items():
                if isinstance(value, Mapping):
                    merged[str(key)] = dict(value)
    return _build_builtin_maps(merged)


_BUILTIN_CACHE_KEY: Optional[Tuple[Optional[int], Optional[str], Optional[int]]] = None
_BUILTIN_LOCALES: Dict[str, Dict[str, Any]] = {}
_BUILTIN_BY_ALIAS: Dict[str, Dict[str, Any]] = {}


def _get_builtin_locale_maps() -> Tuple[Dict[str, Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    global _BUILTIN_CACHE_KEY, _BUILTIN_LOCALES, _BUILTIN_BY_ALIAS
    packaged_mtime = _PACKAGED_LOCALES_FILE.stat().st_mtime_ns if _PACKAGED_LOCALES_FILE.is_file() else None
    manifest = _monorepo_locale_manifest()
    manifest_key = (str(manifest), manifest.stat().st_mtime_ns) if manifest is not None else (None, None)
    cache_key = (packaged_mtime, manifest_key[0], manifest_key[1])
    if cache_key != _BUILTIN_CACHE_KEY:
        _BUILTIN_LOCALES, _BUILTIN_BY_ALIAS = _load_builtin_locales()
        _BUILTIN_CACHE_KEY = cache_key
    return _BUILTIN_LOCALES, _BUILTIN_BY_ALIAS


_get_builtin_locale_maps()

_CANONICAL_PACKS: Dict[str, Mapping[str, Any]] = {}
_LANGUAGE_PACKS: Dict[str, Mapping[str, Any]] = {}

Locale = Union[str, Mapping[str, Any]]


def _lookup_locale_entry(mapping: Mapping[str, Any], canonical_mapping: Mapping[str, Any], value: str) -> Optional[Any]:
    key = _normalize_locale_key(value)
    if not key:
        return None
    if key in mapping:
        return mapping[key]
    parts = key.split("-")
    if len(parts) >= 2 and len(parts[1]) == 4:
        script_key = "-".join(parts[:2])
        if script_key in mapping:
            return mapping[script_key]
    return canonical_mapping.get(parts[0])


def register_locale(pack: Mapping[str, Any]) -> None:
    """Register a serializable Jantt language pack for subsequent calls by ID."""
    if not isinstance(pack.get("id"), str) or not pack["id"].strip():
        raise ValueError("A language pack requires a non-empty id.")
    aliases = pack.get("aliases", [])
    if not isinstance(aliases, (list, tuple)) or not all(isinstance(alias, str) for alias in aliases):
        raise ValueError("Language pack aliases must be strings.")
    canonical = _normalize_locale_key(pack["id"])
    previous = _CANONICAL_PACKS.get(canonical)
    if previous is not None:
        stale = [k for k, v in _LANGUAGE_PACKS.items() if v is previous]
        for k in stale:
            del _LANGUAGE_PACKS[k]
    _CANONICAL_PACKS[canonical] = pack
    _LANGUAGE_PACKS[canonical] = pack
    for alias in aliases:
        if alias.strip():
            _LANGUAGE_PACKS[_normalize_locale_key(alias)] = pack


_POLL_INTERVAL_MS = 50
_LOAD_TIMEOUT_MS = 10000

_MOUNT_SCRIPT = """
(function () {
  var config = __CONFIG__;
  var attempts = 0;
  var maxAttempts = __MAX_ATTEMPTS__;
  async function initChart() {
    var container = document.getElementById(config.containerId);
    if (!container) return;
    var api = window.Jantt && (window.Jantt.default || window.Jantt);
    if (api && typeof api.mount === "function") {
      var renderError = config.renderError;
      try {
        var locale = config.locale;
        if (config.localePackUrl) {
          var loaded = await import(config.localePackUrl);
          locale = (loaded && (loaded.default || Object.values(loaded).find(function (v) { return v && typeof v === "object" && v.id; }))) || loaded;
          if (locale && locale.dir) container.dir = locale.dir;
          if (locale && locale.viewer && locale.viewer.embedRenderError) {
            renderError = locale.viewer.embedRenderError;
          }
        }
        api.mount(container, config.plan, { themeClassName: config.themeClassName, autoCascade: true, locale: locale });
      } catch (err) {
        container.textContent = renderError + (err && err.message ? err.message : err);
      }
    } else if (++attempts < maxAttempts) {
      setTimeout(initChart, __POLL_MS__);
    } else {
      container.textContent = config.loadError;
    }
  }
  if (document.readyState === "complete" || document.readyState === "interactive") {
    initChart();
  } else {
    document.addEventListener("DOMContentLoaded", initChart);
  }
})();
"""


def _script_json(value: Any) -> str:
    """Serializes ``value`` as JSON that is safe to embed inside an HTML <script> element."""
    try:
        text = json.dumps(value, allow_nan=False)  # ensure_ascii (the default) also escapes U+2028/U+2029
    except ValueError as e:
        raise ValueError(
            "The plan contains NaN or infinite numbers, which are not valid JSON. Clean the data first, "
            "or build the plan with jantt.from_dataframe(), which drops missing values."
        ) from e
    return text.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")


def _resolve_theme(theme: str) -> str:
    if theme in THEMES:
        return theme
    if theme in _LEGACY_THEMES:
        warnings.warn(
            f"theme={theme!r} is not a Jantt engine theme; using 'light'. Valid themes: {', '.join(THEMES)}.",
            FutureWarning,
            stacklevel=3,
        )
        return _LEGACY_THEMES[theme]
    raise ValueError(f"Unknown theme {theme!r}. Valid themes: {', '.join(THEMES)}.")


def _css_height(height: Union[str, int, float]) -> str:
    if isinstance(height, numbers.Real) and not isinstance(height, bool):  # includes numpy numbers
        if not math.isfinite(height) or height <= 0:
            raise ValueError(f"height must be a positive number of pixels, got {height!r}")
        return f"{float(height):g}px"
    text = str(height).strip()
    if not _CSS_LENGTH.match(text):
        raise ValueError(f"Invalid height {height!r}; use a number of pixels or a CSS length such as '600px', '80vh' or '100%'.")
    return text


def _plan_dict(plan_or_df: Any) -> Dict[str, Any]:
    if isinstance(plan_or_df, JanttPlan):
        return plan_or_df.to_dict()
    if isinstance(plan_or_df, Mapping):
        return dict(plan_or_df)
    return from_dataframe(plan_or_df).to_dict()


def to_html(
    plan_or_df: Any,
    height: Union[str, int] = "600px",
    theme: str = "light",
    standalone: bool = True,
    cdn_version: Optional[str] = None,
    locale: Locale = "en",
) -> str:
    """
    Renders an interactive HTML snippet with the complete Jantt Gantt chart engine.

    ``height`` is a CSS length ('600px', '80vh', '100%') or a number of pixels. ``theme`` is one of
    ``jantt.THEMES``. ``cdn_version`` pins the @jantt/standalone release loaded from unpkg and
    defaults to this package's version. Use ``locale="zh-CN"`` for Simplified Chinese or
    pass a language pack dictionary or a registered ID.
    """
    from . import __version__

    plan_dict = _plan_dict(plan_or_df)
    theme_class = f"jantt-theme-{_resolve_theme(theme)}"
    css_height = _css_height(height)
    version = cdn_version or __version__
    if not _CDN_VERSION.match(version):
        raise ValueError(f"Invalid cdn_version {version!r}; expected a version such as '1.1.0'.")

    base = _CDN_BASE.format(version=version)
    script_url = base + "jantt.standalone.iife.js"
    # Releases ship dist/style.css; Vite 8 builds made without build.lib.cssFileName emit dist/standalone.css.
    css_url, css_fallback_url = base + "style.css", base + "standalone.css"
    container_id = f"jantt_container_{uuid.uuid4().hex[:8]}"

    pack_url = None
    viewer: Dict[str, str] = {}
    dir_attr: Optional[str] = None
    if isinstance(locale, str):
        pack = _lookup_locale_entry(_LANGUAGE_PACKS, _CANONICAL_PACKS, locale)
        if pack is not None:
            locale = pack
            chart_locale = pack["id"]
            dir_attr = pack.get("dir") if pack.get("dir") in ("ltr", "rtl") else None
            if isinstance(pack.get("viewer"), Mapping):
                viewer = dict(pack["viewer"])
        else:
            builtin_locales, builtin_by_alias = _get_builtin_locale_maps()
            builtin = _lookup_locale_entry(builtin_by_alias, builtin_locales, locale)
            if builtin is not None:
                chart_locale = builtin["id"]
                pack_url = builtin.get("cdnUrl") or (_LOCALE_CDN_BASE.format(version=version) + builtin["file"])
                viewer = dict(builtin.get("viewer") or {}) if isinstance(builtin.get("viewer"), Mapping) else {}
                dir_attr = builtin.get("dir") if builtin.get("dir") in ("ltr", "rtl") else None
                locale = chart_locale
            else:
                chart_locale = "en"
                locale = "en"
    elif isinstance(locale, Mapping):
        if not isinstance(locale.get("id"), str) or not locale["id"].strip():
            raise ValueError("A language pack dictionary requires a non-empty id.")
        chart_locale = locale["id"]
        dir_attr = locale.get("dir") if locale.get("dir") in ("ltr", "rtl") else None
        if isinstance(locale.get("viewer"), Mapping):
            viewer = dict(locale["viewer"])
    else:
        raise TypeError(f"locale must be a string ID or a language pack mapping, got {type(locale).__name__}.")

    messages = {**_DEFAULT_VIEWER_MESSAGES, **viewer}
    render_error = viewer.get("renderError") or messages["embedRenderError"]
    load_error_tpl = viewer.get("loadError") or messages["embedLoadError"]
    load_error = load_error_tpl.format(url=script_url) if "{url}" in load_error_tpl else load_error_tpl
    html_lang = html.escape(chart_locale)
    dir_html_attr = f' dir="{html.escape(dir_attr)}"' if dir_attr else ""
    config = {
        "containerId": container_id,
        "plan": plan_dict,
        "themeClassName": theme_class,
        "scriptUrl": script_url,
        "locale": dict(locale) if isinstance(locale, Mapping) else locale,
        "localePackUrl": pack_url,
        "renderError": render_error,
        "loadError": load_error,
    }
    mount_script = (
        _MOUNT_SCRIPT.replace("__CONFIG__", _script_json(config))
        .replace("__MAX_ATTEMPTS__", str(_LOAD_TIMEOUT_MS // _POLL_INTERVAL_MS))
        .replace("__POLL_MS__", str(_POLL_INTERVAL_MS))
    )

    html_content = f"""
<div id="{container_id}" lang="{html_lang}"{dir_html_attr} style="width: 100%; height: {css_height}; min-height: 400px; border-radius: 8px; overflow: hidden; background: #ffffff;"></div>
<link rel="stylesheet" href="{html.escape(css_url)}" crossorigin="anonymous" onerror="this.onerror=null;this.href='{html.escape(css_fallback_url)}';">
<script src="{html.escape(script_url)}" crossorigin="anonymous"></script>
<script>{mount_script}</script>
"""

    if standalone:
        title = html.escape(str((plan_dict.get("meta") or {}).get("title") or messages["pageTitle"]))
        return f"""<!DOCTYPE html>
<html lang="{html_lang}"{dir_html_attr}>
<head>
  <meta charset="utf-8">
  <title>{title}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body {{ margin: 0; padding: 16px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }}
  </style>
</head>
<body>
{html_content}
</body>
</html>"""

    return html_content


def show(
    plan_or_df: Any,
    height: Union[str, int] = "600px",
    theme: str = "light",
    locale: Locale = "en",
) -> Any:
    """
    Displays an interactive Jantt Gantt chart in a JupyterLab / IPython notebook.
    """
    html_snippet = to_html(plan_or_df, height=height, theme=theme, standalone=False, locale=locale)
    try:
        from IPython.display import HTML  # type: ignore
        return HTML(html_snippet)
    except ImportError:
        return html_snippet


def streamlit(
    plan_or_df: Any,
    height: int = 600,
    theme: str = "light",
    locale: Locale = "en",
) -> Any:
    """
    Renders an interactive Jantt Gantt chart inside a Streamlit application. ``height`` is in pixels.
    """
    try:
        import streamlit.components.v1 as components  # type: ignore
    except ImportError as e:
        raise ImportError("Streamlit is required to use jantt.streamlit(). Run: pip install streamlit") from e
    if isinstance(height, bool) or not isinstance(height, numbers.Integral) or height <= 0:
        raise ValueError(f"height must be a positive number of pixels, got {height!r}")
    height = int(height)  # numpy integers -> int for Streamlit
    html_snippet = to_html(plan_or_df, height=height, theme=theme, standalone=False, locale=locale)
    return components.html(html_snippet, height=height, scrolling=True)
