import { copyFileSync, mkdirSync } from "node:fs";

const source = new URL("../../packages/standalone/dist/", import.meta.url);
const target = new URL("../dist/viewer/", import.meta.url);
mkdirSync(target, { recursive: true });
for (const file of ["jantt.standalone.iife.js", "style.css"]) {
  copyFileSync(new URL(file, source), new URL(file, target));
}
