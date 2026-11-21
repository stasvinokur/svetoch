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
    def __init__(self, max_commands):
        self._max_commands = max_commands
        self._commands = []
        self._next_id = 0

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

    def clear(self):
        self._push(type="clear")


def create_console(help_text, max_commands):
    world = World(max_commands)

    def help():
        print(help_text)

    namespace = {"__name__": "__console__", "world": world, "help": help, "hsv": hsv, "kelvin": kelvin}

    def run(source, first_id):
        world._next_id = first_id
        try:
            value = eval_code(source, globals=namespace, filename="<console>")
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
