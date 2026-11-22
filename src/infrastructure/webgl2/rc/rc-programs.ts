import { LIGHTING_PRESETS } from "@domain/engine/lighting/cascade-config";
import { SUN_INNER_COSINE, SUN_OUTER_COSINE } from "@domain/engine/lighting/environment";
import { MAX_CRYSTALS } from "@domain/game/crystals";
import type { GlContext } from "../gl-context";
import { ResourceRegistry } from "../resource-registry";
import distanceFragment from "../shaders/rc/distance.frag.glsl?raw";
import jumpFragment from "../shaders/rc/jump.frag.glsl?raw";
import lightFragment from "../shaders/rc/light.frag.glsl?raw";
import lightVertex from "../shaders/rc/light.vert.glsl?raw";
import lightingFragment from "../shaders/rc/lighting.frag.glsl?raw";
import mergeFragment from "../shaders/rc/merge.frag.glsl?raw";
import postFragment from "../shaders/rc/post.frag.glsl?raw";
import sceneFragment from "../shaders/rc/scene.frag.glsl?raw";
import skyShader from "../shaders/rc/sky.glsl?raw";
import seedFragment from "../shaders/rc/seed.frag.glsl?raw";
import syncFragment from "../shaders/rc/sync.frag.glsl?raw";
import march from "../shaders/rc/march.glsl?raw";
import traceFragment from "../shaders/rc/trace.frag.glsl?raw";
import probeFragment from "../shaders/rc/probe.frag.glsl?raw";
import { RcProgramCache, RcResources } from "./rc-resources";
import { RcSprites } from "./rc-sprites";

export const SKY_UNIFORMS = ["uSky", "uDirectionalSky", "uZenith", "uSunRadiance", "uSunDirection"] as const;
const OUTDOOR_DEFINE = `#define OUTDOOR_SKY
#define SUN_OUTER ${SUN_OUTER_COSINE}
#define SUN_INNER ${SUN_INNER_COSINE}
`;

export function createRcPrograms(resources: RcResources, cave: boolean, outdoor: boolean, sprites: boolean, probe: boolean) {
  const caveDefine = cave ? "#define CAVE_MATERIALS\n" : "";
  const outdoorDefine = outdoor ? OUTDOOR_DEFINE : "";
  const mergeUniforms = ["uNear", "uFar", "uGrid", "uFarGrid", "uRaySide", "uHasFar", "uFarOffset"] as const;
  const worldUniforms = ["uWorld", "uPalette", "uZoneOrigin"] as const;
  return {
    scene: resources.program("scene_mrt", caveDefine + outdoorDefine + sceneFragment, [
      ...worldUniforms, "uOutside", ...(outdoor ? ["uOpenAir"] as const : []), ...(cave ? ["uLiquid", "uTime"] as const : []),
    ]),
    light: resources.program("emissive_add", caveDefine + outdoorDefine + lightFragment, [
      "uZone", ...(cave ? worldUniforms : []), ...(cave && outdoor ? ["uOpenAir"] as const : []),
    ], lightVertex),
    seed: resources.program("jfa_seed", seedFragment, ["uGeometry"]),
    jump: resources.program("jfa_jump", jumpFragment, ["uSeeds", "uJump"]),
    distance: resources.program("jfa_distance", distanceFragment, ["uSeeds", "uGeometry"]),
    trace: resources.program("rc_trace", outdoorDefine + skyShader + march + traceFragment, [
      "uGeometry", "uAlbedo", "uEmission", "uDistance", "uPrevious", "uGrid", "uRaySide",
      "uSpacing", "uBaseSpacing", "uInterval", "uBounce", "uProbePhase", "uHistoryOffset", "uHistoryPhase", ...(outdoor ? SKY_UNIFORMS : ["uSky"] as const),
    ]),
    merge: resources.program("rc_merge", mergeFragment, mergeUniforms),
    mean: sprites
      ? resources.program("irr_mean", "#define KEEP_DIRECTIONS\n" + mergeFragment, mergeUniforms) : null,
    lighting: resources.program("lighting", caveDefine + outdoorDefine + (outdoor ? skyShader : "") + lightingFragment, [
      "uGeometry", "uAlbedo", "uEmission", "uIrradiance", "uDistance", "uSpacing", "uProbePhase",
      ...(cave ? ["uSeeds"] as const : []),
      ...(outdoor ? [...SKY_UNIFORMS, "uSkyView"] as const : []),
    ]),
    post: resources.program("post", postFragment, ["uColor", "uOutput", "uViewOffset"]),
    sprites: sprites ? RcSprites.program(resources) : null,
    sync: resources.program("sync", syncFragment, ["uIrradiance"]),
    probe: probe ? resources.program("probe_gather", `#define MAX_POINTS ${MAX_CRYSTALS}\n` + probeFragment, [
      "uMean", "uDirections0", "uDirections1", "uDirections2", "uGeometry", "uPlayer", "uOrigin", "uPhase",
      "uSpacing", "uPoints[0]",
    ]) : null,
  };
}

export function registerRcPrograms(context: GlContext) {
  return context.resources.register({
    create: () => {
      const registry = new ResourceRegistry();
      return { registry, cache: new RcProgramCache(registry) };
    },
    destroy: ({ registry }) => registry.destroy(),
  });
}

export async function prepareRcPrograms(context: GlContext, game: boolean) {
  const { gl, capabilities } = context;
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  if (!parallel || !context.canRender) return;
  const programs = registerRcPrograms(context);
  const { cache, registry } = programs.current!;
  const scales = new Set(Object.values(LIGHTING_PRESETS).map(({ jfaScale }) => jfaScale));
  const formats = capabilities.colorBufferFloat || capabilities.colorBufferHalfFloat ? [true, false] : [true];
  try {
    const batch = cache.submitBatch(() => {
      for (const byte of formats) {
        for (const scale of scales) {
          const resources = new RcResources(gl, registry, byte, scale, cache);
          createRcPrograms(resources, game, false, game, game);
          if (game) createRcPrograms(resources, true, true, true, false);
        }
      }
    });
    for (const program of batch) {
      while (programs.current?.cache === cache && context.canRender
        && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      if (programs.current?.cache !== cache || !context.canRender) break;
    }
    return programs;
  } catch (error) {
    programs.release();
    if (context.canRender) console.warn(error);
  }
}
