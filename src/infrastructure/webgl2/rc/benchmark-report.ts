import type { RenderFrame } from "@app/dto/render-frame";
import type { PassMetrics } from "@app/dto/pass-metrics";
import { BASE_PASS_NAMES, PASS_NAMES, PROBE_PASS, SPRITE_PASS } from "../gpu-pass-timer";
import type { RadianceRenderer } from "../radiance-renderer";

export function describePasses(
  gpu: Float64Array | null, sync: Float64Array | null, sprites: boolean, legacyReport = false,
): PassMetrics {
  const samples = sync ?? gpu;
  const passesMs: Record<string, number | null> = {};
  const names = sprites ? PASS_NAMES : BASE_PASS_NAMES;
  for (let i = 0; i < names.length; i++) {
    if (!legacyReport && !sprites && names[i] === "P11 post") passesMs[SPRITE_PASS] = null;
    const name = names[i];
    if (legacyReport && (name === SPRITE_PASS || name === PROBE_PASS)) continue;
    const ms = samples?.[i];
    passesMs[name] = ms !== undefined && Number.isFinite(ms) ? ms : null;
  }
  return { source: sync ? "sync-замер" : gpu ? "GPU-замер" : null, passesMs };
}

export function measureSyncSummary(renderer: RadianceRenderer, frame: RenderFrame) {
  const rc = new Float64Array(3);
  const full = new Float64Array(3);
  for (let i = 0; i < rc.length; i++) {
    rc[i] = renderer.measureBatch(frame, true, 4);
    full[i] = renderer.measureBatch(frame, false, 4);
  }
  return { source: "sync-замер" as const, rcMs: rc.sort()[1], frameMs: full.sort()[1] };
}

export function measureBenchmarkGpu(renderer: RadianceRenderer, frame: RenderFrame, sprites: boolean) {
  renderer.pollTimers();
  const reliability = renderer.timerReliability;
  const livePasses = renderer.gpuPasses;
  let sync: { source: "sync-замер"; rcMs: number | null; frameMs: number | null } = {
    source: "sync-замер", rcMs: null, frameMs: null,
  };
  try {
    sync = measureSyncSummary(renderer, frame);
  } catch (error) {
    console.warn(error);
  }
  let syncPasses: Float64Array | null = null;
  if (!livePasses) {
    try { syncPasses = renderer.measurePasses(frame, 4); } catch (error) { console.warn(error); }
  }
  let spritePassMs: number | null = null;
  if (sprites) {
    try { spritePassMs = renderer.measureSpritePass(frame, 16); } catch (error) { console.warn(error); }
  }
  return {
    gpu: { reliability, ...describePasses(livePasses, syncPasses, sprites, true) },
    sync,
    ...(sprites ? { spritePass: { name: SPRITE_PASS, source: "sync-замер", ms: spritePassMs } } : {}),
  };
}
