import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = resolve(frontendRoot, "public");
mkdirSync(publicDir, { recursive: true });

await build({
  configFile: false,
  root: frontendRoot,
  publicDir: false,
  build: {
    lib: {
      entry: resolve(frontendRoot, "src/widget.js"),
      name: "HelpDeskWidget",
      formats: ["iife"],
      fileName: () => "widget.js",
    },
    outDir: publicDir,
    emptyOutDir: false,
  },
});

console.log("Built embeddable widget -> public/widget.js");
