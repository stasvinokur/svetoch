import subprocess
import sys
from pathlib import Path

import pytest

from tools import check_boundaries


def write_source(root: Path, path: str, source: str) -> None:
    module = root / path
    module.parent.mkdir(parents=True, exist_ok=True)
    module.write_text(source, encoding="utf-8")


@pytest.mark.parametrize(("path", "source", "rule"), [
    ("src/domain/engine/world/world.ts", 'import { state } from "@domain/game/state"', "layer-import"),
    ("src/domain/engine/world/world.ts", 'import type { Clock } from "@app/ports/clock"', "layer-import"),
    ("src/domain/engine/world/world.ts", 'export * from "@ui/hud/view"', "layer-import"),
    ("src/domain/engine/world/world.ts", 'import "@infra/webgl2/render"', "infrastructure-import"),
    ("src/domain/game/game.ts", 'export type { Input } from "../../application/input"', "layer-import"),
    ("src/domain/game/game.ts", 'export * as hud from "@ui/hud/view"', "layer-import"),
    ("src/domain/game/game.ts", 'const runtime = import("@infra/pyodide/runtime")', "infrastructure-import"),
    ("src/application/game/start.ts", 'import(/* lazy */\n"../../presentation/title/view")', "layer-import"),
    ("src/application/game/start.ts", 'import { state } from "../../state"', "layer-import"),
    ("src/application/game/start.ts", 'import type { Clock } from "@infra/browser/clock"', "infrastructure-import"),
    ("src/presentation/hud/hud.tsx", 'export * from "/src/infrastructure/webgl2/render.ts"', "infrastructure-import"),
    ("src/presentation/hud/hud.tsx", 'import "../../main.ts"', "layer-import"),
    ("src/presentation/hud/hud.tsx", 'const view = <><span></span>{void import("@infra/browser/input")}</>;',
     "infrastructure-import"),
    ("src/infrastructure/browser/input.js", 'import view, { format } from "@ui/title/view"', "layer-import"),
    ("src/infrastructure/browser/input.js", 'export { start } from "../../main.ts"', "layer-import"),
    ("src/main.mjs", 'import "@domain/../infrastructure/browser/clock"', "infrastructure-import"),
    ("src/extra.js", r'import("\x40infra/browser/input")', "infrastructure-import"),
    ("src/extra.js", 'import(`@infra/pyodide/runtime`)', "infrastructure-import"),
    ("src/application/game/start.ts", 'type View = import("@ui/hud/view").View', "layer-import"),
])
def test_forbidden_import(tmp_path, path, source, rule):
    write_source(tmp_path, path, "// module under test\n" + source)
    violations = check_boundaries.check_project(tmp_path)
    assert [(finding.path, finding.line, finding.rule) for finding in violations] == [(path, 2, rule)]
    assert "→" in str(violations[0])


@pytest.mark.parametrize("path", [
    "src/domain/engine/world/world.ts",
    "src/domain/game/entities/player.ts",
    "src/domain/version.ts",
    "src/application/game/start.ts",
])
@pytest.mark.parametrize("reference", [
    "window", "document", "navigator", "WebGL2RenderingContext", "AudioContext",
    "requestAnimationFrame", "fetch", "localStorage", "sessionStorage", "indexedDB",
    "performance", "Worker", "HTMLElement", "XMLHttpRequest", "HTMLButtonElement",
    "setTimeout", "matchMedia", "globalThis.fetch", 'globalThis?.["localStorage"]',
    '`template ${ `nested ${document}` }`',
    r"d\u006fcument",
])
def test_browser_reference_in_inner_layer(tmp_path, path, reference):
    write_source(tmp_path, path, "\nconst reference = " + reference + ";\n")
    violations = check_boundaries.check_project(tmp_path)
    assert [(finding.path, finding.line, finding.rule) for finding in violations] == [
        (path, 2, "browser-global"),
    ]


@pytest.mark.parametrize("source", [
    "export const history = [];",
    "function at(location: number) { return location; }",
    "const screen = [0, 0];",
    "let self;",
])
def test_ambiguous_identifier_in_engine(tmp_path, source):
    write_source(tmp_path, "src/domain/engine/world/coordinates.ts", source)
    assert check_boundaries.check_project(tmp_path) == []


@pytest.mark.parametrize(("reference", "name"), [
    ("globalThis.location", "location"),
    ("globalThis.history", "history"),
    ("globalThis.screen", "screen"),
    ("globalThis.self", "self"),
    ('globalThis?.["location"]', "location"),
    ("window.history", "window"),
    ("document.title", "document"),
])
def test_browser_member_in_engine(tmp_path, reference, name):
    path = "src/domain/engine/world/coordinates.ts"
    write_source(tmp_path, path, f"const value = {reference};")
    assert check_boundaries.check_project(tmp_path) == [
        check_boundaries.Violation(path, 1, "browser-global", f"{name} is forbidden in domain/engine"),
    ]


def test_runtime_dependencies(tmp_path):
    (tmp_path / "package.json").write_text('{\n  "dependencies": {"fixture": "1.0.0"}\n}', encoding="utf-8")
    violations = check_boundaries.check_project(tmp_path)
    assert [(finding.path, finding.line, finding.rule) for finding in violations] == [
        ("package.json", 2, "runtime-dependencies"),
    ]


def test_clean_project(tmp_path):
    (tmp_path / "package.json").write_text('{"devDependencies": {"fixture": "1.0.0"}, "dependencies": {}}',
                                          encoding="utf-8")
    write_source(tmp_path, "src/domain/engine/world/player.ts", r"""
// window; import "@infra/browser/input"
/* document; export * from "@ui/hud/view" */
const string = 'fetch "Worker" and import("@infra/browser/input")';
const template = `document \${escaped} ${{ name: "performance" }.name}`;
const pattern = /document|performance|fetch/;
const metrics = { performance: 1 };
export const score = metrics.performance;
import { step } from "@domain/engine/sim/step";
""")
    write_source(tmp_path, "src/domain/game/player.ts", 'import "../engine/world/player";')
    write_source(tmp_path, "src/application/game/player.ts", 'export { score } from "@domain/engine/world/player";')
    write_source(tmp_path, "src/infrastructure/browser/adapter.ts",
                 'import type { Clock } from "@app/ports/clock"; import "../webgl2/render"; performance.now();')
    write_source(tmp_path, "src/presentation/title/view.ts",
                 'import "@app/game/player"; import "../hud/view"; document.createElement("main");')
    write_source(tmp_path, "src/main.ts",
                 'import "@infra/browser/adapter"; import "@ui/title/view"; window.addEventListener("load", start);')
    write_source(tmp_path, "tests/unit/version.test.ts", 'import "@infra/browser/adapter";')
    assert check_boundaries.check_project(tmp_path) == []


def test_cli_report(tmp_path):
    command = [sys.executable, check_boundaries.__file__, str(tmp_path)]
    clean = subprocess.run(command, capture_output=True, text=True, check=True)
    assert clean.stdout == ""
    write_source(tmp_path, "src/application/game/start.ts", "\nconst name = document.title;")
    invalid = subprocess.run(command, capture_output=True, text=True, check=False)
    assert invalid.returncode == 1
    assert invalid.stdout == "src/application/game/start.ts:2: browser-global — document is forbidden in application\n"
