import type { PlayableZone } from "@app/game/zone-navigation";

export const ROUTE_DISPLAY = {
  zone1: { roman: "I", name: "Пещера", goal: "Найди выход", detail: "~1:18 · отражённый свет, светлячки" },
  zone2: { roman: "II", name: "Кристальный грот", goal: "Зажги кристаллы", detail: "~0:52 · смешение цветов" },
  zone3: { roman: "III", name: "Лавовая кузня", goal: "Пройди через кузню", detail: "~0:52 · площадной свет, тени маятника" },
  zone4: { roman: "IV", name: "Рассвет", goal: "Выйди к рассвету", detail: "~0:37 · свет неба, титры" },
} as const satisfies Record<PlayableZone, { roman: string; name: string; goal: string; detail: string }>;

export function formatRunTime(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
