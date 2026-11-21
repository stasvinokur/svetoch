import type { RendererState, RendererStateListener } from "@app/ports/renderer";
import { ResourceRegistry } from "./resource-registry";

type FailureSource = "render" | "restore";

function probeCapabilities(gl: WebGL2RenderingContext) {
  const debugRenderer = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    colorBufferFloat: gl.getExtension("EXT_color_buffer_float"),
    colorBufferHalfFloat: gl.getExtension("EXT_color_buffer_half_float"),
    timerQuery: gl.getExtension("EXT_disjoint_timer_query_webgl2"),
    textureFloatLinear: gl.getExtension("OES_texture_float_linear"),
    maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
    renderer: String(gl.getParameter(debugRenderer?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)),
  };
}

export class GlContext {
  readonly resources = new ResourceRegistry();
  private readonly stateListeners = new Set<RendererStateListener>();
  private state: RendererState = "active";
  failureSource: FailureSource | null = null;
  private detectedCapabilities: ReturnType<typeof probeCapabilities>;

  static create(canvas: HTMLCanvasElement): GlContext | null {
    let gl: WebGL2RenderingContext | null;
    try {
      gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "high-performance",
      });
    } catch {
      return null;
    }
    return gl ? new GlContext(canvas, gl) : null;
  }

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    readonly gl: WebGL2RenderingContext,
  ) {
    this.detectedCapabilities = probeCapabilities(gl);
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
  }

  get capabilities(): Readonly<ReturnType<typeof probeCapabilities>> {
    return this.detectedCapabilities;
  }

  get canRender(): boolean {
    return this.state === "active" && !this.gl.isContextLost();
  }

  onStateChange(listener: RendererStateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => { this.stateListeners.delete(listener); };
  }

  fail(error: unknown, source: FailureSource = "render"): void {
    if (this.gl.isContextLost()) {
      this.resources.invalidate();
      this.setState("suspended");
      return;
    }
    this.resources.destroy();
    console.error(error);
    this.failureSource = source;
    this.setState("failed");
  }

  retry(): void {
    if (this.state === "failed" && !this.gl.isContextLost()) this.onContextRestored();
  }

  private setState(state: RendererState): void {
    this.state = state;
    for (const listener of this.stateListeners) listener(state);
  }

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.resources.invalidate();
    this.setState("suspended");
  };

  private readonly onContextRestored = (): void => {
    try {
      this.detectedCapabilities = probeCapabilities(this.gl);
      this.resources.restore();
    } catch (error) {
      this.fail(error, "restore");
      return;
    }
    this.failureSource = null;
    this.setState("active");
  };

  debugLoseContext(): void {
    const extension = this.gl.getExtension("WEBGL_lose_context");
    if (!extension) return;

    window.setTimeout(() => {
      if (this.gl.isContextLost()) return;
      this.canvas.addEventListener("webglcontextlost", () => {
        window.setTimeout(() => extension.restoreContext(), 1000);
      }, { once: true });
      extension.loseContext();
    }, 1000);
  }
}
