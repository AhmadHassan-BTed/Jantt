import { defineConfig, type Plugin } from "vite";
import dts from "vite-plugin-dts";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parse, resolve } from "node:path";

const localesDir = resolve(import.meta.dirname, "src/locales");
const localeFiles = existsSync(localesDir)
  ? readdirSync(localesDir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.endsWith(".ts") &&
          entry.name !== "index.ts" &&
          !entry.name.endsWith(".d.ts") &&
          !entry.name.endsWith(".test.ts")
      )
      .map((entry) => entry.name)
      .sort()
  : [];

const localeEntries = Object.fromEntries(
  localeFiles.map((fileName) => [`locales/${parse(fileName).name}`, resolve(localesDir, fileName)])
);

function normalizeLocaleKey(value: string): string {
  return value.trim().replace(/_/g, "-").toLowerCase();
}

function isPackLike(value: unknown): value is {
  id: string;
  dir?: string;
  aliases?: unknown;
  labels: Record<string, unknown>;
  viewer?: Record<string, unknown>;
} {
  return Boolean(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof (value as { id?: unknown }).id === "string" &&
      (value as { id: string }).id.trim().length > 0 &&
      (value as { labels?: unknown }).labels &&
      typeof (value as { labels?: unknown }).labels === "object" &&
      !Array.isArray((value as { labels?: unknown }).labels)
  );
}

/** Emits dist/locales-manifest.json from every built locale module so downstream bridges stay in sync. */
function emitLocaleManifestPlugin(): Plugin {
  return {
    name: "jantt-locale-manifest",
    apply: "build",
    closeBundle() {
      const distDir = resolve(import.meta.dirname, "dist");
      const distLocalesDir = resolve(distDir, "locales");
      const req = createRequire(import.meta.url);
      const manifest: Record<string, unknown> = {};

      if (existsSync(distLocalesDir)) {
        const cjsFiles = readdirSync(distLocalesDir)
          .filter((name) => name.endsWith(".cjs"))
          .sort();

        for (const file of cjsFiles) {
          const fullPath = resolve(distLocalesDir, file);
          delete req.cache[fullPath];
          const mod = req(fullPath) as Record<string, unknown> | undefined;
          const pack =
            mod && typeof mod === "object"
              ? isPackLike(mod.default)
                ? mod.default
                : Object.values(mod).find(isPackLike)
              : undefined;
          if (!pack) continue;

          const entry: Record<string, unknown> = {
            id: pack.id,
            file: file.replace(/\.cjs$/, ".js")
          };
          const aliases = Array.isArray(pack.aliases)
            ? pack.aliases.filter((a): a is string => typeof a === "string" && a.trim().length > 0)
            : [];
          if (aliases.length > 0) entry.aliases = aliases;
          if (pack.dir === "ltr" || pack.dir === "rtl") entry.dir = pack.dir;
          if (pack.viewer && typeof pack.viewer === "object") {
            const viewer: Record<string, string> = {};
            for (const key of ["pageTitle", "embedRenderError", "embedLoadError"] as const) {
              const val = pack.viewer[key];
              if (typeof val === "string" && val) viewer[key] = val;
            }
            if (Object.keys(viewer).length > 0) entry.viewer = viewer;
          }
          manifest[normalizeLocaleKey(pack.id)] = entry;
        }
      }

      mkdirSync(distDir, { recursive: true });
      writeFileSync(resolve(distDir, "locales-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    }
  };
}

export default defineConfig({
  plugins: [
    dts({
      rollupTypes: true,
      include: ["src"]
    }),
    emitLocaleManifestPlugin()
  ],
  build: {
    lib: {
      entry: {
        index: resolve(import.meta.dirname, "src/index.ts"),
        ...localeEntries
      },
      formats: ["es", "cjs"],
      fileName: (format, entry) => `${entry}.${format === "es" ? "js" : "cjs"}`,
      // Emitted as dist/theme.css, the target of the "./theme.css" and "./style.css" exports.
      cssFileName: "theme"
    },
    rolldownOptions: {
      // Declared in "dependencies": consumers' bundlers resolve and dedupe it.
      external: ["fflate"],
      output: {
        exports: "named"
      }
    }
  }
});
