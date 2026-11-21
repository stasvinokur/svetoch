let wasmMode = null;
const nativeInstantiateStreaming = WebAssembly.instantiateStreaming?.bind(WebAssembly);

WebAssembly.instantiateStreaming = async (source, imports) => {
  try {
    const response = await source;
    if (!response.ok) {
      throw new Error(`WebAssembly: HTTP ${response.status} (${response.url})`);
    }
    const mime = response.headers.get("Content-Type")?.trim().toLowerCase();
    if (nativeInstantiateStreaming && mime === "application/wasm") {
      wasmMode = "instantiateStreaming";
      return await nativeInstantiateStreaming(response, imports);
    }
    wasmMode = "arrayBuffer + instantiate";
    return await WebAssembly.instantiate(await response.arrayBuffer(), imports);
  } catch (error) {
    // The Pyodide loader can log a WASM failure and leave its startup promise pending.
    self.postMessage({ type: "error", error: String(error) });
    throw error;
  }
};

self.onmessage = async ({ data: { renamed } }) => {
  try {
    const directory = renamed ? "314.0.8-renamed" : "314.0.8";
    const indexURL = new URL(`./py/${directory}/`, self.location.href);
    const entry = new URL(renamed ? "pyodide.js" : "pyodide.mjs", indexURL);
    const { loadPyodide } = await import(entry.href);
    const options = { indexURL: indexURL.href };

    if (renamed) {
      // The pinned loader defaults to importing pyodide.asm.mjs.
      const assembly = await import(new URL("pyodide.asm.js", indexURL).href);
      const lock = await fetch(new URL("pyodide-lock.json", indexURL));
      if (!lock.ok) throw new Error(`Файл Pyodide lock: HTTP ${lock.status}`);
      options.createPyodideModule = assembly.default;
      options.stdLibURL = new URL("python_stdlib.bin", indexURL).href;
      options.lockFileContents = await lock.json();
      options.packageBaseUrl = indexURL.href;
    }

    const pyodide = await loadPyodide(options);
    self.postMessage({ type: "ready", wasmMode });
    self.postMessage({ type: "result", value: pyodide.runPython("1+1") });
  } catch (error) {
    self.postMessage({ type: "error", error: String(error) });
  }
};
