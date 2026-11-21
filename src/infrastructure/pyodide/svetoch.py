import json
import sys
from difflib import get_close_matches
from math import isfinite
from traceback import format_exception_only

from pyodide.code import eval_code


def _number(value, name):
    if type(value) not in (int, float):
        raise TypeError(f"{name} должен быть конечным числом")
    try:
        if isfinite(value):
            return value
    except OverflowError:
        pass
    raise ValueError(f"{name} должен быть конечным числом")


def hsv(h, s, v):
    return ("hsv", _number(h, "h"), _number(s, "s"), _number(v, "v"))


def kelvin(k):
    return ("kelvin", _number(k, "k"))


def _color(value):
    if isinstance(value, str):
        return value
    if isinstance(value, tuple):
        if len(value) == 4 and value[0] == "hsv":
            return hsv(*value[1:])
        if len(value) == 2 and value[0] == "kelvin":
            return kelvin(value[1])
    raise TypeError("Цвет должен быть именем CSS, #rrggbb, hsv() или kelvin()")


def _suggest(name, candidates):
    matches = get_close_matches(name, candidates, n=1)
    return f" (did you mean {matches[0]!r}?)" if matches else ""


class World:
    def __init__(self, max_commands, clear_timers, snapshot):
        self._max_commands = max_commands
        self._commands = []
        self._next_id = 0
        self._clear_timers = clear_timers
        self._snapshot = snapshot

    def _push(self, **command):
        if len(self._commands) == self._max_commands:
            raise ValueError(f"В ячейке допустимо до {self._max_commands} команд")
        self._commands.append(command)

    def __getattr__(self, name):
        raise AttributeError(f"world.{name} не найден")

    def light(self, x=None, y=None, color="orange", radius=1.25, power=1):
        self._push(type="light", x=None if x is None else _number(x, "x"),
                   y=None if y is None else _number(y, "y"), color=_color(color),
                   radius=_number(radius, "radius"), power=_number(power, "power"))
        light_id = self._next_id
        self._next_id += 1
        return light_id

    def flare(self, color="cyan"):
        self._push(type="flare", color=_color(color))

    def spawn(self, kind, n, x=None, y=None):
        self._push(type="spawn", kind=kind, count=_number(n, "n"),
                   x=None if x is None else _number(x, "x"),
                   y=None if y is None else _number(y, "y"))

    def dig(self, x, y, r):
        self._push(type="dig", x=_number(x, "x"), y=_number(y, "y"), radius=_number(r, "r"))

    def fill(self, x, y, w, h, material="stone"):
        self._push(type="fill", x=_number(x, "x"), y=_number(y, "y"),
                   width=_number(w, "w"), height=_number(h, "h"), material=material)

    def material(self, name, color=None, glow=None):
        self._push(type="material", name=name, color=None if color is None else _color(color),
                   glow=None if glow is None else _color(glow))

    def sky(self, color):
        self._push(type="sky", color=_color(color))

    @property
    def lava_y(self):
        return self._snapshot()["lavaY"]

    @property
    def version(self):
        return self._snapshot()["version"]

    def clear(self):
        self._push(type="clear")
        self._clear_timers()


class Point:
    def __init__(self, snapshot, key):
        self._snapshot = snapshot
        self._key = key

    @property
    def x(self):
        point = self._snapshot()[self._key]
        return point["x"] if point is not None else None

    @property
    def y(self):
        point = self._snapshot()[self._key]
        return point["y"] if point is not None else None


class Player(Point):
    def __init__(self, snapshot, push):
        super().__init__(snapshot, "player")
        self._push = push

    def teleport(self, x, y):
        self._push(type="teleport", x=_number(x, "x"), y=_number(y, "y"))


class Game:
    def __init__(self, snapshot, push):
        self._snapshot = snapshot
        self._push = push

    @property
    def speed(self):
        return self._snapshot()["speed"]

    @speed.setter
    def speed(self, value):
        self._push(type="speed", value=_number(value, "game.speed"))


class GI:
    def __init__(self, snapshot, push):
        self._snapshot = snapshot
        self._push = push

    @property
    def preset(self):
        return self._snapshot()["gi"]["preset"]

    @preset.setter
    def preset(self, value):
        self._push(type="preset", value=value)

    @property
    def bounce(self):
        return self._snapshot()["gi"]["bounce"]

    @bounce.setter
    def bounce(self, value):
        self._push(type="bounce", value=value)

    @property
    def view(self):
        return self._snapshot()["gi"]["view"]

    @view.setter
    def view(self, value):
        self._push(type="view", value=value)

    def stats(self):
        gi = self._snapshot()["gi"]
        return {key: gi[key] for key in ("preset", "format", "rc_ms", "fps", "emitters")}


def create_console(help_text, world_help, max_commands, max_timers, min_seconds):
    snapshot = {}
    timers = {}
    staged = {}
    next_timer_id = 0
    get_snapshot = lambda: snapshot
    world = World(max_commands, lambda: staged.clear(), get_snapshot)

    def help(obj=None):
        if obj is None or obj is world:
            print(world_help if obj is world else help_text)
        else:
            print(help_text)

    def schedule(seconds, fn, repeat):
        nonlocal next_timer_id
        seconds = _number(seconds, "seconds")
        if seconds < min_seconds:
            raise ValueError(f"Интервал таймера должен быть от {min_seconds} секунды")
        if not callable(fn):
            raise TypeError("Второй аргумент таймера должен быть функцией")
        if len(staged) >= max_timers:
            raise ValueError(f"Доступно до {max_timers} активных таймеров. Используйте world.clear().")
        next_timer_id += 1
        staged[next_timer_id] = (seconds, repeat, fn)

    def every(seconds, fn):
        schedule(seconds, fn, True)

    def after(seconds, fn):
        schedule(seconds, fn, False)

    namespace = {
        "__name__": "__console__", "world": world, "help": help, "hsv": hsv, "kelvin": kelvin,
        "player": Player(get_snapshot, world._push), "cursor": Point(get_snapshot, "cursor"),
        "cam": Point(get_snapshot, "cam"), "game": Game(get_snapshot, world._push),
        "gi": GI(get_snapshot, world._push), "every": every, "after": after, "clear": world.clear,
    }

    def run(mode, argument, first_id, snapshot_json):
        nonlocal snapshot, timers, staged
        if mode == "commit":
            if argument:
                timers = staged
            staged = {}
            return json.dumps([(key, seconds, repeat) for key, (seconds, repeat, _) in timers.items()])
        snapshot = json.loads(snapshot_json)
        world._next_id = first_id
        callback = None
        if mode == "timer":
            timer = timers.get(argument)
            if timer is not None:
                _, repeat, callback = timer
                if not repeat:
                    del timers[argument]
        staged = timers.copy()
        try:
            if mode == "cell":
                value = eval_code(argument, globals=namespace, filename="<console>")
            else:
                if callback is not None:
                    callback()
                value = None
            result = None if value is None else repr(value)[:4096]
            return json.dumps({"commands": world._commands, "result": result}, allow_nan=False)
        except (Exception, SystemExit, KeyboardInterrupt) as error:
            message = "".join(format_exception_only(error)).strip()
            if isinstance(error, NameError) and error.name:
                message += _suggest(error.name, namespace)
            return json.dumps({"error": message[:8192]})
        finally:
            world._commands.clear()
            sys.stdout.flush()
            sys.stderr.flush()

    return run
