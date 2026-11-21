export const WORLD_HELP = `Координаты и размеры в блоках (1 блок = 8 пикселей). X вправо, Y вниз.
world.light(x=None, y=None, color="orange", radius=1.25, power=1) → id
world.flare(color="cyan")                        бросить временный огонь
world.spawn("firefly" | "spark", n, x=None, y=None)
world.dig(x, y, r)                               вырезать круг
world.fill(x, y, w, h, material="stone")          заполнить прямоугольник
world.material(name, color=None, glow=None)      поменять цвет и эмиссию материала
world.sky(color)                                 цвет света за зоной трассировки
world.clear() / clear()                          убрать скриптовые объекты и таймеры
world.lava_y                                     глубина лавы под игроком или None
world.version                                    версия сборки, доступна и в py-lite
Цвета: имя CSS, #rrggbb, hsv(h, s, v), kelvin(k). Оттенок HSV в градусах.`;

export const SCRIPT_HELP = `${WORLD_HELP}

player.x, player.y, player.teleport(x, y)
cursor.x, cursor.y                              None за пределами кадра
cam.x, cam.y                                    левый верхний угол камеры
game.speed = 0.25…2                              скорость симуляции
gi.preset = "high" | "medium" | "low" | "potato"  ручной выбор качества
gi.bounce = True | False
gi.view = "scene" | "jfa" | "distance" | "cascade" | "indirect" | "normals" | "final"
gi.stats()                                       пресет, формат, RC, FPS, излучатели
every(seconds, fn), after(seconds, fn)          повторить или вызвать один раз
До 8 таймеров, интервал от 0.1 секунды. «Стоп» отключает все таймеры.
Enter — выполнить · Shift+Enter — новая строка · ↑/↓ — история`;
