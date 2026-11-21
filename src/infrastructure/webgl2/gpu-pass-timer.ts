import { classifyTimers } from "@app/engine/quality-calibration";
import type { FrameMetrics, TimerReliability } from "@app/ports/frame-metrics";
import type { PassTiming } from "./pass-graph";

const LIGHTING_PASSES = [
  "P1 scene_mrt", "P2 emissive_add", "P3 jfa_seed", "P4 jfa_jump", "P5 sdf",
  "P6 rc_trace", "P7 rc_merge", "P8 irr_mean", "P9 lighting",
] as const;

export const SPRITE_PASS = "P10 sprites";
export const BASE_PASS_NAMES = [...LIGHTING_PASSES, "P11 post"] as const;
export const PROBE_PASS = "P12 probe";
export const PASS_NAMES = [...LIGHTING_PASSES, SPRITE_PASS, "P11 post", PROBE_PASS] as const;

const RING_SIZE = 4;
const EMA_WEIGHT = 0.2;
const LIVE = 1;
const CALIBRATION = 2;

interface TimerExtension {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

export class GpuPassTimer implements PassTiming {
  private readonly queries: WebGLQuery[] = [];
  private readonly timestamps = new Float64Array(RING_SIZE);
  private readonly kinds = new Uint8Array(RING_SIZE);
  private readonly counts = new Uint8Array(RING_SIZE);
  private readonly sample: Float64Array;
  readonly averages: Float64Array;
  private head = 0;
  private pending = 0;
  private slot = -1;
  private cursor = 0;
  private calibrationPending = 0;
  private calibrationCount = 0;
  private calibrationTotal = 0;
  private calibrationSync = 0;
  reliability: TimerReliability = "unavailable";
  hasAverages = false;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly ext: TimerExtension | null,
    private readonly metrics: FrameMetrics,
    private readonly passCount: number = PASS_NAMES.length,
  ) {
    this.sample = new Float64Array(passCount);
    this.averages = new Float64Array(passCount);
    this.averages.fill(NaN);
    if (!ext) return;
    for (let i = 0; i < RING_SIZE * this.passCount; i++) {
      const query = gl.createQuery();
      if (!query) {
        this.destroy();
        return;
      }
      this.queries.push(query);
    }
    this.reliability = "unverified";
  }

  destroy(): void {
    for (const query of this.queries) this.gl.deleteQuery(query);
    this.queries.length = 0;
  }

  startCalibration(): boolean {
    if (!this.ext || this.reliability === "unavailable" || this.pending !== 0) return false;
    this.calibrationTotal = this.calibrationCount = this.calibrationSync = 0;
    return true;
  }

  finishCalibration(syncMs: number): void {
    this.calibrationSync = syncMs;
  }

  beginFrame(time: number, calibrating: boolean): void {
    if (this.pending === RING_SIZE || (calibrating ? !this.queries.length : this.reliability !== "reliable")) return;
    this.slot = (this.head + this.pending) % RING_SIZE;
    this.cursor = this.slot * this.passCount;
    this.timestamps[this.slot] = time;
    this.kinds[this.slot] = calibrating ? CALIBRATION : LIVE;
    if (calibrating) this.calibrationPending++;
  }

  begin(): void {
    if (this.slot >= 0) this.gl.beginQuery(this.ext!.TIME_ELAPSED_EXT, this.queries[this.cursor++]);
  }

  end(): void {
    if (this.slot >= 0) this.gl.endQuery(this.ext!.TIME_ELAPSED_EXT);
  }

  endFrame(): void {
    if (this.slot < 0) return;
    this.counts[this.slot] = this.cursor - this.slot * this.passCount;
    this.slot = -1;
    this.pending++;
  }

  resetLiveSamples(): void {
    for (let i = 0; i < RING_SIZE; i++) {
      if (this.kinds[i] === LIVE) this.kinds[i] = 0;
    }
    this.hasAverages = false;
    this.averages.fill(NaN);
    this.metrics.resetGpu();
  }

  private discardDisjoint(): void {
    this.kinds.fill(0);
    if (this.calibrationPending > 0) this.reliability = "unverified";
    this.calibrationPending = 0;
    this.resetLiveSamples();
  }

  poll(): void {
    if (!this.ext || !this.pending) return;
    const gl = this.gl;
    if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) this.discardDisjoint();

    while (this.pending) {
      const first = this.head * this.passCount;
      const count = this.counts[this.head];
      for (let i = count - 1; i >= 0; i--) {
        if (!gl.getQueryParameter(this.queries[first + i], gl.QUERY_RESULT_AVAILABLE)) return;
      }
      let total = 0;
      if (this.kinds[this.head] !== 0) {
        for (let i = 0; i < count; i++) {
          this.sample[i] = Number(gl.getQueryParameter(this.queries[first + i], gl.QUERY_RESULT)) / 1e6;
          total += this.sample[i];
        }
        if (gl.getParameter(this.ext.GPU_DISJOINT_EXT)) this.discardDisjoint();
      }

      if (this.kinds[this.head] === CALIBRATION) {
        this.calibrationTotal += total;
        this.calibrationCount++;
        if (--this.calibrationPending === 0) {
          this.reliability = classifyTimers(this.calibrationTotal / this.calibrationCount, this.calibrationSync);
        }
      } else if (this.kinds[this.head] === LIVE) {
        for (let i = 0; i < count; i++) {
          this.averages[i] = Number.isFinite(this.averages[i])
            ? this.averages[i] + EMA_WEIGHT * (this.sample[i] - this.averages[i]) : this.sample[i];
        }
        this.hasAverages = true;
        this.metrics.gpuRecorded(this.timestamps[this.head], total);
      }
      this.kinds[this.head] = 0;
      this.head = (this.head + 1) % RING_SIZE;
      this.pending--;
    }
  }
}
