export const EXAMPLES = [
  {
    label: "Радуга", tone: "amber", python: true, source: `from math import cos, sin, pi
for i in range(7):
    a = pi * (i + 1) / 8
    world.light(player.x + 10*cos(a), player.y - 2 - 8*sin(a),
                color=hsv(i*50, 0.95, 1), radius=1.1, power=0.65)`,
  },
  { label: "Красные стены", tone: "red", python: false, source: 'world.material("stone", color="red")' },
  {
    label: "Пробить к лаве", tone: "amber", python: true, source: `depth = world.lava_y
if depth is None:
    print("Под героем нет лавы. В Лавовой кузне встаньте над лавой.")
else:
    y = player.y
    while y < depth:
        world.dig(player.x, y, 1)
        y += 1.5`,
  },
  { label: "Светлячки", tone: "cyan", python: false, source: 'world.spawn("firefly", 60)' },
  {
    label: "Рассвет", tone: "amber", python: true, source: `dawn = 0
world.sky("#17253d")
def sunrise():
    global dawn
    dawn = min(1, dawn + 0.02)
    world.sky(hsv(223 - 188*dawn, 0.63, 0.24 + 0.76*dawn))
every(0.1, sunrise)`,
  },
  { label: "Рентген из Python", tone: "cyan", python: false, source: 'gi.view = "cascade"' },
  {
    label: "Орбита", tone: "violet", python: true, source: `from math import cos, sin
angle = 0
def orbit():
    global angle
    angle += 0.34
    for i in range(6):
        a = angle + i * 1.0472
        world.spawn("spark", 1, player.x + 6*cos(a), player.y - 2 + 4*sin(a))
every(0.18, orbit)`,
  },
] as const;
