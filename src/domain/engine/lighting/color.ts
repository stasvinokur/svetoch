export interface LinearColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(value: number): number {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

export function linearColor(r: number, g: number, b: number): LinearColor {
  return { r: srgbToLinear(r), g: srgbToLinear(g), b: srgbToLinear(b) };
}

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** HSV uses hue in degrees and saturation/value in [0, 1]. Returns linear RGB. */
export function hsv(hue: number, saturation: number, value: number): LinearColor {
  const h = ((hue % 360 + 360) % 360) / 60;
  const v = clampUnit(value);
  const chroma = v * clampUnit(saturation);
  const floor = v - chroma;
  const mid = chroma * (1 - Math.abs(h % 2 - 1));
  switch (Math.floor(h)) {
    case 0: return linearColor(v, mid + floor, floor);
    case 1: return linearColor(mid + floor, v, floor);
    case 2: return linearColor(floor, v, mid + floor);
    case 3: return linearColor(floor, mid + floor, v);
    case 4: return linearColor(mid + floor, floor, v);
    default: return linearColor(v, floor, mid + floor);
  }
}

/** Approximate black-body display color, converted from sRGB to linear RGB. */
export function kelvin(temperature: number): LinearColor {
  const t = Math.max(1000, Math.min(40000, temperature)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661
    : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.044792731;
  return linearColor(clampUnit(r / 255), clampUnit(g / 255), clampUnit(b / 255));
}
