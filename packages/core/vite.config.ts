import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [
    dts({
      rollupTypes: true,
      include: ["src"]
    })
  ],
  build: {
    lib: {
      entry: {
        index: resolve(import.meta.dirname, "src/index.ts"),
        "locales/zh-CN": resolve(import.meta.dirname, "src/locales/zh-CN.ts")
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
