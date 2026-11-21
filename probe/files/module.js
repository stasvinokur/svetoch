if (typeof document === "undefined") {
  self.postMessage({ type: "result", value: "probe-module" });
} else {
  globalThis.probeModuleExecutions += 1;
}

export const probeModule = true;
