import { createReadStream, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const pyodidePrefix = "py/314.0.8/";
const installed = new URL("./node_modules/pyodide/", import.meta.url);
const pythonChunks = "assets/python/[name]-[hash].js";

function pyodideFiles(): Plugin {
  const files = new Map([
    ["pyodide.js", { url: new URL("pyodide.mjs", installed), mime: "application/javascript" }],
    ["pyodide.asm.js", { url: new URL("pyodide.asm.mjs", installed), mime: "application/javascript" }],
    ["pyodide.asm.wasm", { url: new URL("pyodide.asm.wasm", installed), mime: "application/wasm" }],
    ["python_stdlib.data", { url: new URL("python_stdlib.zip", installed), mime: "application/octet-stream" }],
    ["pyodide-lock.json", { url: new URL("pyodide-lock.json", installed), mime: "application/json" }],
    ["pyodide-license.html", {
      url: new URL("./src/infrastructure/pyodide/pyodide-license.html", import.meta.url), mime: "text/html; charset=utf-8",
    }],
  ]);
  return {
    name: "svetoch-pyodide",
    configureServer(server) {
      server.middlewares.use(`/${pyodidePrefix.slice(0, -1)}`, (req, res, next) => {
        const path = new URL(req.url ?? "/", "http://localhost").pathname;
        const file = files.get(path.slice(1));
        if (!file || (req.method !== "GET" && req.method !== "HEAD")) return next();
        try {
          res.setHeader("Content-Type", file.mime);
          res.setHeader("Content-Length", statSync(file.url).size);
          if (req.method === "HEAD") res.end();
          else createReadStream(file.url).on("error", (error) => res.destroy(error)).pipe(res);
        } catch (error) {
          next(error);
        }
      });
    },
    generateBundle() {
      for (const [name, file] of files) {
        this.emitFile({ type: "asset", fileName: pyodidePrefix + name, source: readFileSync(file.url) });
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [pyodideFiles()],
  build: {
    manifest: true,
    rolldownOptions: {
      output: {
        assetFileNames(asset) {
          return asset.names.includes("python-console.css")
            ? "assets/python/[name]-[hash][extname]" : "assets/[name]-[hash][extname]";
        },
        chunkFileNames(chunk) {
          return /\/(browser-script-runtime|apply-script-commands|python-console)\.ts$/.test(chunk.facadeModuleId ?? "")
            ? pythonChunks : "assets/[name]-[hash].js";
        },
      },
    },
  },
  worker: {
    format: "es",
    rolldownOptions: { output: { entryFileNames: pythonChunks } },
  },
  resolve: {
    alias: {
      "@domain": fileURLToPath(new URL("./src/domain", import.meta.url)),
      "@app": fileURLToPath(new URL("./src/application", import.meta.url)),
      "@infra": fileURLToPath(new URL("./src/infrastructure", import.meta.url)),
      "@ui": fileURLToPath(new URL("./src/presentation", import.meta.url)),
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
  },
});
