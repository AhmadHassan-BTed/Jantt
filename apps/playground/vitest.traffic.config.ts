import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config.ts";

/** Only the emulator traffic cases (src/traffic/*.emu.tsx); see scripts/measure-traffic.sh. */
export default defineConfig((env) =>
  mergeConfig(typeof base === "function" ? base(env) : base, {
    test: {
      include: ["src/traffic/**/*.emu.tsx"],
      pool: "forks",
      maxWorkers: 1,
      fileParallelism: false,
      testTimeout: 900_000,
      hookTimeout: 120_000
    }
  })
);
