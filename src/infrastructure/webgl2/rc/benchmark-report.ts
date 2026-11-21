import type { RenderFrame } from "@app/dto/render-frame";
import type { PassMetrics } from "@app/dto/pass-metrics";
import { PASS_NAMES } from "../gpu-pass-timer";
import type { RadianceRenderer } from "../radiance-renderer";

export function describePasses(gpu: Float64Array | null, sync: Float64Array | null): PassMetrics {
  const samples = sync ?? gpu;
  const passesMs: Record<string, number | null> = {};
  for (let i = 0; i < PASS_NAMES.length; i++) passesMs[PASS_NAMES[i]] = samples?.[i] ?? null;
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
