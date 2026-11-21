"""Check the layer rules for the project's TypeScript and JavaScript modules."""

import argparse
import json
import posixpath
import re
from dataclasses import dataclass
from pathlib import Path


ALIASES = {
    "@domain": "src/domain",
    "@app": "src/application",
    "@infra": "src/infrastructure",
    "@ui": "src/presentation",
}
DOMAIN_LAYERS = {"domain/engine", "domain/game", "domain"}
APPLICATION_LAYERS = DOMAIN_LAYERS | {"application"}
ALLOWED_IMPORTS = {
    "domain/engine": {"domain/engine"},
    "domain/game": DOMAIN_LAYERS,
    "domain": DOMAIN_LAYERS,
    "application": APPLICATION_LAYERS,
    "infrastructure": APPLICATION_LAYERS | {"infrastructure"},
    "presentation": APPLICATION_LAYERS | {"presentation"},
}
COMPOSITION_ROOT = "src/main.ts"
SOURCE_EXTENSIONS = {".ts", ".tsx", ".js", ".mjs"}
ASSET_QUERY = re.compile(r"(?:url|raw)(?:&(?:inline|no-inline))?")

BROWSER_GLOBALS = frozenset("""
    window document navigator
    Window Document Navigator Location History Screen
    NodeList Element HTMLElement HTMLCanvasElement HTMLImageElement
    HTMLAudioElement HTMLVideoElement HTMLInputElement HTMLDivElement
    WebGLRenderingContext WebGL2RenderingContext CanvasRenderingContext2D
    OffscreenCanvas OffscreenCanvasRenderingContext2D Image ImageData ImageBitmap
    Audio AudioContext OfflineAudioContext AudioNode AudioBuffer AudioWorklet
    requestAnimationFrame cancelAnimationFrame requestIdleCallback cancelIdleCallback
    setTimeout clearTimeout setInterval clearInterval
    performance Performance PerformanceObserver
    fetch XMLHttpRequest WebSocket EventSource
    localStorage sessionStorage indexedDB IDBFactory IDBDatabase caches CacheStorage
    Worker SharedWorker ServiceWorker BroadcastChannel
    KeyboardEvent MouseEvent PointerEvent TouchEvent
    MutationObserver ResizeObserver IntersectionObserver matchMedia
    addEventListener removeEventListener dispatchEvent getComputedStyle
    devicePixelRatio innerWidth innerHeight postMessage createImageBitmap
""".split())
GLOBAL_THIS_ONLY = frozenset({"location", "history", "screen", "self"})
BROWSER_TYPES = re.compile(r"(?:HTML\w+Element|SVG\w*Element|WebGL\w+)")

UNICODE_ESCAPE = r"\\u(?:[0-9a-fA-F]{4}|\{[0-9a-fA-F]+\})"
JS_ESCAPE = re.compile(
    rf"{UNICODE_ESCAPE}|\\x[0-9a-fA-F]{{2}}|\\(?:\r\n|[\s\S])"
)
JS_ESCAPES = {"n": "\n", "r": "\r", "t": "\t", "v": "\v", "f": "\f",
              "b": "\b", "0": "\0", "\n": "", "\r": "", "\r\n": ""}
TOKEN = re.compile(
    rf"""
    (?P<trivia>\s+|//[^\r\n]*|/\*[\s\S]*?(?:\*/|\Z))
    |(?P<string>"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*')
    |(?P<word>(?:[^\W\d]|\$|{UNICODE_ESCAPE})(?:[\w$]|{UNICODE_ESCAPE})*)
    |(?P<symbol>\?\.|\+\+|--|=>|.)
    """,
    re.VERBOSE,
)
TEMPLATE_PART = re.compile(r"(?:\\[\s\S]|\$(?!\{)|[^\\`$])*(?P<end>`|\$\{|\Z)")
REGEX_LITERAL = re.compile(r"/(?:\\[^\r\n]|\[(?:\\[^\r\n]|[^\]\\\r\n])*\]|[^/\\[\r\n])+/[a-z]*")
REGEX_STARTS = frozenset("""
    ( [ { = => : ; , ? ! ~ + - * % & | ^ < > return throw case typeof void delete yield await
""".split())


@dataclass(frozen=True)
class Token:
    kind: str
    value: str
    line: int


@dataclass(frozen=True)
class ModuleReference:
    specifier: str | None
    type_only: bool = False
    unresolved: str = "computed import() target"


@dataclass(frozen=True)
class Violation:
    path: str
    line: int
    rule: str
    detail: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}: {self.rule} — {self.detail}"


def decode_escapes(value: str) -> str:
    def replace(match: re.Match[str]) -> str:
        escape = match[0][1:]
        if len(escape) > 1 and escape[0] in {"u", "x"}:
            codepoint = int(escape[1:].strip("{}"), 16)
            return chr(codepoint) if codepoint <= 0x10FFFF else match[0]
        return JS_ESCAPES.get(escape, escape)

    return JS_ESCAPE.sub(replace, value)


def tokenize(source: str, *, jsx: bool = False) -> list[Token]:
    """Keep identifiers and module strings, skipping comments and literal text."""
    tokens = []
    position = 0
    line = 1

    def advance(end: int) -> None:
        nonlocal position, line
        line += source.count("\n", position, end)
        position = end

    def read_template(start: int, start_line: int) -> None:
        interpolated = False
        while match := TEMPLATE_PART.match(source, position):
            advance(match.end())
            if match["end"] == "`":
                if interpolated:
                    tokens.append(Token("literal", "", line))
                else:
                    tokens.append(Token("string", source[start + 1:position - 1], start_line))
                return
            if not match["end"]:
                return
            interpolated = True
            tokens.append(Token("symbol", "${", line))
            read_code(interpolation=True)

    def read_code(interpolation: bool = False) -> None:
        braces = 0
        previous = ""
        while position < len(source):
            if source.startswith("#!", position) and position == 0:
                advance(source.find("\n") if "\n" in source else len(source))
                continue
            match = TOKEN.match(source, position)
            assert match is not None
            start, start_line = position, line
            kind, value = match.lastgroup, match[0]
            advance(match.end())
            if kind == "trivia":
                continue
            if value == "`":
                read_template(start, start_line)
                previous = "literal"
                continue
            if value == "/" and (not previous or previous in REGEX_STARTS):
                # A JSX closing tag starts with </, which also resembles a regex after <.
                regex = None if jsx and source[start - 1:start] == "<" else REGEX_LITERAL.match(source, start)
                if regex:
                    advance(regex.end())
                    tokens.append(Token("literal", "", start_line))
                    previous = "literal"
                    continue
            if interpolation and value == "}" and not braces:
                tokens.append(Token("symbol", value, start_line))
                return
            if value == "{":
                braces += 1
            elif value == "}":
                braces -= 1
            if kind == "word":
                value = decode_escapes(value)
            if kind == "string":
                value = value[1:-1]
            tokens.append(Token(kind, value, start_line))
            previous = value if kind in {"word", "symbol"} else "literal"

    read_code()
    return tokens


def token_at(tokens: list[Token], index: int) -> Token:
    if 0 <= index < len(tokens):
        return tokens[index]
    return Token("", "", 0)


def call_specifier(tokens: list[Token], opening: int) -> str | None:
    argument = token_at(tokens, opening + 1)
    end = token_at(tokens, opening + 2)
    if argument.kind == "string" and end.kind == "symbol" and end.value in {")", ","}:
        return decode_escapes(argument.value)
    return None


def module_reference(tokens: list[Token], index: int) -> ModuleReference | None:
    """Distinguish module references from declarations that only export local names."""
    keyword = tokens[index].value
    cursor = index + 1
    first = token_at(tokens, cursor)
    if keyword == "import":
        if first.kind == "string":
            return ModuleReference(decode_escapes(first.value))
        if first.value == "(":
            return ModuleReference(call_specifier(tokens, cursor))
        if first.value == "." and token_at(tokens, cursor + 1).value == "meta":
            access = token_at(tokens, cursor + 2).value
            member = token_at(tokens, cursor + 3)
            if (access in {".", "?."} and member.value in {"glob", "globEager"}) or (
                access == "[" and member.kind == "string" and decode_escapes(member.value) in {"glob", "globEager"}
            ):
                return ModuleReference(None, unresolved="import.meta.glob target")
            return None

    type_only = first.value == "type" and token_at(tokens, cursor + 1).value not in {"from", ",", "="}
    if type_only:
        cursor += 1
    has_default = keyword == "import" and token_at(tokens, cursor).kind == "word"
    if has_default:
        cursor += 1
        if [token.value for token in tokens[cursor:cursor + 3]] == ["=", "require", "("]:
            return ModuleReference(call_specifier(tokens, cursor + 2), type_only)
        if token_at(tokens, cursor).value == ",":
            cursor += 1

    clause = token_at(tokens, cursor)
    if clause.kind == "symbol" and clause.value == "{":
        cursor += 1
        has_specifiers = False
        all_type_only = True
        while cursor < len(tokens) and (tokens[cursor].kind, tokens[cursor].value) != ("symbol", "}"):
            start = cursor
            while cursor < len(tokens) and (tokens[cursor].kind != "symbol" or tokens[cursor].value not in {",", "}"}):
                cursor += 1
            has_specifiers = True
            # `type as Alias` imports a value named `type`.
            all_type_only &= (tokens[start].value == "type" and cursor - start > 1
                              and (tokens[start + 1].value != "as" or cursor - start != 3))
            if token_at(tokens, cursor).value == ",":
                cursor += 1
        type_only |= not has_default and has_specifiers and all_type_only
        cursor += 1
    elif clause.kind == "symbol" and clause.value == "*":
        cursor += 1
        if token_at(tokens, cursor).value == "as":
            cursor += 2
    elif keyword == "export":
        return None

    source = token_at(tokens, cursor + 1)
    if token_at(tokens, cursor).value == "from" and source.kind == "string":
        return ModuleReference(decode_escapes(source.value), type_only)
    return None


def layer_of(path: str) -> str | None:
    if path == COMPOSITION_ROOT:
        return COMPOSITION_ROOT
    for layer in ALLOWED_IMPORTS:
        prefix = f"src/{layer}"
        if path == prefix or path.startswith(prefix + "/"):
            return layer
    if path == "src" or path.startswith("src/"):
        return "src"
    return None


def imported_layer(source: str, specifier: str) -> str | None:
    specifier = re.split(r"[?#]", specifier, maxsplit=1)[0]
    for alias, prefix in ALIASES.items():
        if specifier == alias or specifier.startswith(alias + "/"):
            return layer_of(posixpath.normpath(prefix + specifier[len(alias):]))
    if specifier.startswith(("./", "../")) or specifier in {".", ".."}:
        target = posixpath.join(posixpath.dirname(source), specifier)
        return layer_of(posixpath.normpath(target))
    if specifier.startswith("/src/"):
        return layer_of(posixpath.normpath(specifier.lstrip("/")))
    return None


def dev_package_import(specifier: str, dev_packages: frozenset[str], layer: str | None) -> bool:
    path, _, query = specifier.partition("#")[0].partition("?")
    segments = path.split("/")
    package_end = 2 if path.startswith("@") else 1
    package = "/".join(segments[:package_end])
    asset_path = segments[package_end:]
    if package not in dev_packages:
        return False
    return not (
        layer == "infrastructure" and asset_path
        and all(segment not in {"", ".", ".."} for segment in asset_path)
        and ASSET_QUERY.fullmatch(query)
    )


def is_browser_name(value: str) -> bool:
    return value in BROWSER_GLOBALS or BROWSER_TYPES.fullmatch(value) is not None


def browser_reference(tokens: list[Token], index: int) -> str | None:
    current = tokens[index].value
    previous = token_at(tokens, index - 1).value
    following = token_at(tokens, index + 1).value
    if current == "globalThis" and previous not in {".", "?."}:
        member_index = index + 1
        if following in {".", "?."}:
            member_index += 1
        member = token_at(tokens, member_index)
        name = None
        if member.value == "[":
            key = token_at(tokens, member_index + 1)
            if key.kind == "string" and token_at(tokens, member_index + 2).value == "]":
                name = decode_escapes(key.value)
        elif following in {".", "?."} and member.kind == "word":
            name = member.value
        if name is not None and (name in GLOBAL_THIS_ONLY or is_browser_name(name)):
            return name
    if is_browser_name(current) and previous not in {".", "?."}:
        if following != ":" or previous not in {"{", ","}:
            return current
    return None


def check_source(path: str, source: str, dev_packages: frozenset[str] = frozenset()) -> list[Violation]:
    layer = layer_of(path)
    tokens = tokenize(source, jsx=path.endswith(".tsx"))
    violations = []
    for index, token in enumerate(tokens):
        if token.kind != "word":
            continue
        if layer in APPLICATION_LAYERS:
            if name := browser_reference(tokens, index):
                violations.append(Violation(
                    path, token.line, "browser-global", f"{name} is forbidden in {layer}",
                ))
        if token.value not in {"import", "export"} or token_at(tokens, index - 1).value in {".", "?."}:
            continue
        reference = module_reference(tokens, index)
        if reference is None:
            continue
        specifier = reference.specifier
        target = imported_layer(path, specifier) if specifier is not None else None
        if target is None and layer in APPLICATION_LAYERS:
            detail = reference.unresolved if specifier is None else f"module {specifier!r}"
            violations.append(Violation(
                path, token.line, "unresolved-import", f"{layer} → {detail}; expected a target in a known layer",
            ))
        elif target == "infrastructure" and layer not in {COMPOSITION_ROOT, "infrastructure"}:
            violations.append(Violation(
                path, token.line, "infrastructure-import",
                f"{layer} → {specifier}; import infrastructure from src/main.ts or infrastructure",
            ))
        elif target is not None and layer in ALLOWED_IMPORTS and target not in ALLOWED_IMPORTS[layer]:
            violations.append(Violation(
                path, token.line, "layer-import", f"{layer} → {target} ({specifier})",
            ))
        elif specifier is not None and not reference.type_only and dev_package_import(specifier, dev_packages, layer):
            violations.append(Violation(
                path, token.line, "dev-package-import",
                f"{specifier!r} is a dev dependency and cannot be imported at runtime",
            ))
    return violations


def check_manifest(source: str) -> tuple[frozenset[str], list[Violation]]:
    path = "package.json"
    try:
        package = json.loads(source)
    except json.JSONDecodeError as error:
        return frozenset(), [Violation(path, error.lineno, "package-json", error.msg)]
    if not isinstance(package, dict):
        return frozenset(), [Violation(path, 1, "package-json", "expected a JSON object")]
    dev_dependencies = package.get("devDependencies", {})
    if not isinstance(dev_dependencies, dict):
        return frozenset(), [Violation(path, 1, "package-json", "devDependencies must be a JSON object")]
    dev_packages = frozenset(dev_dependencies)
    if not package.get("dependencies"):
        return dev_packages, []
    key = re.search(r'"dependencies"\s*:', source)
    line = source.count("\n", 0, key.start()) + 1 if key else 1
    return dev_packages, [Violation(path, line, "runtime-dependencies", "dependencies must be empty or absent")]


def check_project(root: Path) -> list[Violation]:
    manifest = root / "package.json"
    dev_packages, violations = check_manifest(manifest.read_text(encoding="utf-8") if manifest.exists() else "{}")
    for source in sorted((root / "src").rglob("*")):
        if source.suffix in SOURCE_EXTENSIONS and not source.is_symlink() and source.is_file():
            path = source.relative_to(root).as_posix()
            violations.extend(check_source(path, source.read_text(encoding="utf-8"), dev_packages))
    return violations


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", type=Path, default=Path(__file__).resolve().parents[1])
    violations = check_project(parser.parse_args().root)
    for violation in violations:
        print(violation)
    return int(bool(violations))


if __name__ == "__main__":
    raise SystemExit(main())
