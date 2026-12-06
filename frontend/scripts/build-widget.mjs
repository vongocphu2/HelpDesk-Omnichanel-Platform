import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  configFile: false,
  root: frontendRoot,
  build: {
    lib: {
      entry: resolve(frontendRoot, "src/widget.js"),
      name: "HelpDeskWidget",
      formats: ["iife"],
      fileName: "helpdesk-widget",
    },
    outDir: resolve(frontendRoot, "widget-dist"),
    emptyOutDir: true,
  },
});
