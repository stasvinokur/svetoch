"use strict";

const filePaths = [
  "classic.js", "module.js", "module.mjs", "sample.wasm", "sample.zip", "sample.json",
  "sample.png", "sample.bin", "sample.txt", "sample.py", "sample.woff2", "sample.css",
  "sample.svg", "sample.webp", "sample.glsl", "sample.mem", "sample.data", "sample.map",
  "sample.ico", "big-10mb.bin",
].map((name) => `./files/${name}`);

const executionTimeoutMs = 20_000;
const fileTimeoutMs = 120_000;
const pyodideTimeoutMs = 180_000;
globalThis.probeModuleExecutions = 0;

const report = { environment: {}, files: [], checks: [] };
const progress = document.querySelector("#progress");
const copy = document.querySelector("#copy");
const copyStatus = document.querySelector("#copy-status");
const reportText = document.querySelector("#report-text");

function elapsed(started) {
  return Math.round(performance.now() - started);
}

function addRow(table, label, values, result) {
  const row = document.querySelector(table).insertRow();
  const heading = document.createElement("th");
  heading.scope = "row";
  heading.textContent = label;
  row.append(heading);
  for (const value of values) {
    const cell = row.insertCell();
    cell.textContent = value ?? "—";
  }
  if (result) row.cells[1].dataset.result = result;
}

function inspectEnvironment() {
  const page = new URL(location.href);
  page.search = "";
  const environment = {
    checkedAt: new Date().toISOString(),
    url: page.href,
    userAgent: navigator.userAgent,
  };
  const extensions = [
    "EXT_color_buffer_float", "EXT_color_buffer_half_float",
    "EXT_disjoint_timer_query_webgl2", "OES_texture_float_linear",
  ];
  const gl = document.createElement("canvas").getContext("webgl2");
  environment.webgl2 = Boolean(gl);
  for (const name of extensions) environment[name] = gl ? Boolean(gl.getExtension(name)) : null;
  const debug = gl?.getExtension("WEBGL_debug_renderer_info");
  environment.MAX_TEXTURE_SIZE = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : null;
  environment.renderer = gl ? gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) : null;
  environment.unmaskedRenderer = Boolean(debug);
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return environment;
}

async function measureFile(path) {
  const started = performance.now();
  const result = {
    path, status: null, contentType: null, contentEncoding: null, cacheControl: null,
    etag: null, lastModified: null, contentLength: null, bodyBytes: null, error: null,
  };
  try {
    const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(fileTimeoutMs) });
    result.status = response.status;
    result.contentType = response.headers.get("Content-Type");
    result.contentEncoding = response.headers.get("Content-Encoding");
    result.cacheControl = response.headers.get("Cache-Control");
    result.etag = response.headers.get("ETag");
    result.lastModified = response.headers.get("Last-Modified");
    result.contentLength = response.headers.get("Content-Length");
    result.bodyBytes = (await response.arrayBuffer()).byteLength;
  } catch (error) {
    result.error = String(error);
  }
  result.durationMs = elapsed(started);
  report.files.push(result);
  const ok = !result.error && result.status >= 200 && result.status < 300;
  addRow("#file-results", path, [
    result.status, result.contentType, result.contentEncoding, result.cacheControl, result.etag,
    result.lastModified, result.contentLength, result.bodyBytes, result.durationMs, result.error,
  ], ok ? "ok" : "error");
}

async function withTimeout(task, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Истекло время ожидания (${timeoutMs} мс)`)), timeoutMs);
  });
  try {
    return await Promise.race([task, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function loadScript(url, type) {
  const script = document.createElement("script");
  script.src = url;
  if (type) script.type = type;
  const loading = new Promise((resolve, reject) => {
    script.addEventListener("load", resolve);
    script.addEventListener("error", () => reject(new Error(`Ошибка загрузки ${url}`)));
    document.head.append(script);
  });
  try {
    await withTimeout(loading, executionTimeoutMs);
  } finally {
    script.remove();
  }
}

async function runWorker(path, { timeoutMs = executionTimeoutMs, payload, onReady } = {}) {
  const worker = new Worker(path, { type: "module" });
  try {
    const running = new Promise((resolve, reject) => {
      worker.addEventListener("message", ({ data }) => {
        switch (data.type) {
          case "ready": onReady?.(data); break;
          case "result": resolve(data.value); break;
          case "error": reject(new Error(data.error)); break;
        }
      });
      worker.addEventListener("error", (event) => {
        reject(new Error(event.message || `Воркер ${path} не загрузился или не запустился`));
      });
      worker.addEventListener("messageerror", () => reject(new Error(`Некорректное сообщение от ${path}`)));
      if (payload) worker.postMessage(payload);
    });
    return await withTimeout(running, timeoutMs);
  } finally {
    worker.terminate();
  }
}

async function wasmResponse() {
  const response = await fetch("./files/sample.wasm", {
    cache: "no-store", signal: AbortSignal.timeout(executionTimeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

function showCheck(result, details) {
  report.checks.push(result);
  const labels = { ok: "Работает", error: "Ошибка", skipped: "Пропущено" };
  addRow("#code-results", result.name, [labels[result.status], result.durationMs, details], result.status);
}

async function check(name, operation) {
  const started = performance.now();
  const result = { name, status: "ok", durationMs: null, error: null };
  try {
    await operation();
  } catch (error) {
    result.status = "error";
    result.error = String(error);
  }
  result.durationMs = elapsed(started);
  showCheck(result, result.error);
  return result;
}

async function checkPyodide(workerPath, renamed, workerErrors) {
  const name = renamed ? "Pyodide 1+1 · имена .js / .bin" : "Pyodide 1+1 · исходные имена";
  const result = {
    name, status: "ok", workerPath, durationMs: null, readyMs: null,
    resultMs: null, wasmMode: null, value: null, error: null,
  };
  if (!workerPath) {
    result.status = "skipped";
    result.error = `Модульные воркеры недоступны. ${workerErrors.join(" | ")}`;
    showCheck(result, result.error);
    return;
  }
  const started = performance.now();
  try {
    result.value = await runWorker(workerPath, {
      timeoutMs: pyodideTimeoutMs,
      payload: { renamed },
      onReady({ wasmMode }) {
        result.readyMs = elapsed(started);
        result.wasmMode = wasmMode;
      },
    });
    result.resultMs = elapsed(started);
    if (result.value !== 2) throw new Error(`Ожидалось 2, получено ${result.value}`);
  } catch (error) {
    result.status = "error";
    result.error = String(error);
  }
  result.durationMs = elapsed(started);
  const details = [
    workerPath,
    result.readyMs === null ? null : `готовность ${result.readyMs} мс`,
    result.resultMs === null ? null : `1+1 = ${result.value} за ${result.resultMs} мс`,
    result.wasmMode, result.error,
  ];
  showCheck(result, details.filter(Boolean).join(" · "));
}

async function copyReport() {
  const content = JSON.stringify(report, null, 2);
  try {
    await navigator.clipboard.writeText(content);
    copyStatus.textContent = "Отчёт скопирован.";
    return;
  } catch {
    reportText.value = content;
    reportText.hidden = false;
    reportText.select();
  }
  try {
    if (document.execCommand("copy")) {
      reportText.hidden = true;
      copyStatus.textContent = "Отчёт скопирован.";
      return;
    }
  } catch {
    // The selected text remains available for manual copying.
  }
  copyStatus.textContent = "Скопируйте выделенный текст вручную.";
}

async function runProbe() {
  report.environment = inspectEnvironment();
  for (const [label, value] of Object.entries(report.environment)) {
    addRow("#environment", label, [typeof value === "boolean" ? (value ? "Да" : "Нет") : value]);
  }
  for (const path of filePaths) {
    progress.textContent = `Загрузка ${path}…`;
    await measureFile(path);
  }

  progress.textContent = "Проверка скриптов, воркеров и WebAssembly…";
  await check("Classic script .js", async () => {
    await loadScript("./files/classic.js");
    if (globalThis.probeClassicLoaded !== true) throw new Error("Classic-скрипт не выполнился");
  });

  let pyodideWorkerPath = null;
  const workerErrors = [];
  for (const extension of ["js", "mjs"]) {
    const path = `./files/module.${extension}`;
    await check(`Module script .${extension}`, async () => {
      const before = globalThis.probeModuleExecutions;
      await loadScript(`${path}#script`, "module");
      if (globalThis.probeModuleExecutions === before) throw new Error("Модульный скрипт не выполнился");
    });
    await check(`import() .${extension}`, async () => {
      const url = new URL(`${path}#import`, document.baseURI).href;
      const module = await withTimeout(import(url), executionTimeoutMs);
      if (module.probeModule !== true) throw new Error("Модуль не вернул ожидаемый экспорт");
    });
    const result = await check(`Модульный воркер .${extension}`, async () => {
      if (await runWorker(path) !== "probe-module") throw new Error("Воркер вернул неожиданный результат");
    });
    if (result.status === "ok") {
      pyodideWorkerPath ??= `./pyodide-worker.${extension}`;
    } else {
      workerErrors.push(`.${extension}: ${result.error}`);
    }
  }

  await check("WASM · instantiateStreaming", async () => {
    await WebAssembly.instantiateStreaming(await wasmResponse());
  });
  await check("WASM · arrayBuffer + instantiate", async () => {
    await WebAssembly.instantiate(await (await wasmResponse()).arrayBuffer());
  });

  progress.textContent = "Pyodide 1+1 · исходные имена…";
  await checkPyodide(pyodideWorkerPath, false, workerErrors);
  progress.textContent = "Pyodide 1+1 · имена .js / .bin…";
  await checkPyodide(pyodideWorkerPath, true, workerErrors);
  progress.textContent = "Проверка завершена.";
}

copy.addEventListener("click", copyReport);
runProbe().catch((error) => {
  report.error = String(error);
  progress.textContent = `Проверка прервана. ${report.error}`;
}).finally(() => { copy.disabled = false; });
