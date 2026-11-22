export const TARGET_FRAME_MS = 1000 / 60;
const MAX_FRAME_MS = TARGET_FRAME_MS + 0.5;
const GPU_BUDGET_SHARE = 0.8;
const GPU_RECOVERY_SHARE = 0.7;
const OVERLOAD_MS = 500;
const RECOVERY_MS = 5000;

export interface PacingMetrics {
  readonly refreshMs: number;
  readonly gpuP95: number | null;
  readonly frameP50: number | null;
  readonly frameP95: number | null;
  readonly cpuP95: number | null;
}

/** Chooses a refresh divisor independently of the quality ladder. */
export class FramePacing {
  private stride = 1;
  private candidate = 1;
  private candidateSince = 0;
  private candidateUsesGpu = false;

  get k(): number { return this.stride; }

  resetEvidence(): void { this.candidate = this.stride; }

  reset(): void {
    this.stride = 1;
    this.resetEvidence();
  }

  observe(m: PacingMetrics, now: number): boolean {
    const max = Math.max(1, Math.floor(MAX_FRAME_MS / m.refreshMs));
    if (this.stride > max) return this.change(max);

    const gpu = m.gpuP95;
    let next = this.stride;
    if (gpu !== null) {
      next = Math.min(max, Math.max(1, Math.ceil(gpu / (m.refreshMs * GPU_BUDGET_SHARE))));
      if (next < this.stride) {
        next = Math.min(this.stride, Math.max(1, Math.ceil(gpu / (m.refreshMs * GPU_RECOVERY_SHARE))));
      }
    } else {
      const cadence = this.stride * m.refreshMs;
      if (this.stride < max && m.frameP50 !== null && m.frameP95 !== null && m.cpuP95 !== null
          && Math.abs(m.frameP50 - cadence) < m.refreshMs * 0.5
          && m.frameP95 >= cadence + m.refreshMs * 0.5 && m.cpuP95 > cadence * 0.5) {
        next++;
      }
      // Clean intervals at the current stride do not establish headroom for a faster stride.
    }

    const usingGpu = gpu !== null;
    if (next === this.stride || next !== this.candidate || usingGpu !== this.candidateUsesGpu) {
      this.candidate = next;
      this.candidateSince = now;
      this.candidateUsesGpu = usingGpu;
    }
    if (next === this.stride || now - this.candidateSince < (next > this.stride ? OVERLOAD_MS : RECOVERY_MS)) {
      return false;
    }
    return this.change(next);
  }

  private change(next: number): true {
    this.stride = this.candidate = next;
    return true;
  }
}
