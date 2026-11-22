"""Check links in the repository's Markdown documentation."""
from __future__ import annotations

import argparse
from dataclasses import dataclass
from functools import cache
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
import re
import string
import unicodedata
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen


INLINE_CODE = re.compile(
    r"(?<!`)(?P<ticks>`+)(?!`)(?P<code>(?:(?!\n[ \t]*\n)[\s\S])*?)(?<!`)(?P=ticks)(?!`)"
)
BLOCK_START = re.compile(
    rf"(?<!\\)<!--|^ {{0,3}}(?P<fence>`{{3,}}|~{{3,}})[^\n]*|{INLINE_CODE.pattern}", re.MULTILINE,
)
ESCAPE = re.compile(r"\\([" + re.escape(string.punctuation) + "])")
LABEL = r"\[((?:\\.|[^\[\]\\]|\[(?:\\.|[^\[\]\\])*\])*)\]"
PARENS = r"\((?:\\.|[^()\s\\<>]|\((?:\\.|[^()\s\\<>])*\))*\)"
DEST = rf"(?:<([^<>\n]*)>|((?:\\.|[^()\s\\<>]|{PARENS})+))"
TITLE = r'''(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\))'''
INLINE_LINK = re.compile(rf"\([ \t\n]*(?:{DEST})?(?:[ \t\n]+{TITLE})?[ \t\n]*\)")
REFERENCE = re.compile(rf"^ {{0,3}}{LABEL}:[ \t]*{DEST}(?:[ \t]+{TITLE})?[ \t]*$", re.MULTILINE)
BRACKETS = re.compile(rf"(?=(?<!\\){LABEL})")
AUTOLINK = re.compile(r"<(https?://[^<>\s]+)>", re.IGNORECASE)
BARE_URL = re.compile(r"(?<![^\s(])https?://[^<>\s]+", re.IGNORECASE)
ATX = re.compile(r"^ {0,3}#{1,6}(?:[ \t]+|$)(.*)")
SETEXT = re.compile(r"^ {0,3}(?:=+|-+)[ \t]*$")
HTML_TAG = re.compile(r"</?[A-Za-z][\w:-]*(?:\s+(?:\"[^\"]*\"|'[^']*'|[^'\">])*)?\s*/?>")


@dataclass(frozen=True)
class Link:
    target: str
    line: int


def blank(text: str) -> str:
    """Hide syntax while preserving line numbers and match offsets."""
    return re.sub(r"[^\n]", " ", text)


def without_blocks(markdown: str) -> str:
    chunks = []
    offset = 0
    while start := BLOCK_START.search(markdown, offset):
        chunks.append(markdown[offset:start.start()])
        fence = start["fence"]
        if start["code"] is not None:
            chunks.append(start[0])
            offset = start.end()
            continue
        if fence is None:
            end = markdown.find("-->", start.end())
            offset = end + 3 if end >= 0 else len(markdown)
        else:
            close = re.compile(rf"^ {{0,3}}{fence[0]}{{{len(fence)},}}[ \t]*$", re.MULTILINE)
            end = close.search(markdown, start.end())
            offset = end.end() if end else len(markdown)
        chunks.append(blank(markdown[start.start():offset]))
    chunks.append(markdown[offset:])
    return "".join(chunks)


def reference_key(label: str) -> str:
    return " ".join(ESCAPE.sub(r"\1", label).split()).casefold()


class HtmlMarkup(HTMLParser):
    def __init__(self, source: str) -> None:
        super().__init__()
        self.links: list[Link] = []
        self.anchors: set[str] = set()
        self.feed(source)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        for key, value in attrs:
            if value is None:
                continue
            if (tag, key) in {("a", "href"), ("img", "src")}:
                self.links.append(Link(value, self.getpos()[0]))
            if key == "id" or (tag, key) == ("a", "name"):
                self.anchors.add(value)


def parse_links(markdown: str) -> list[Link]:
    body = without_blocks(markdown)
    visible = INLINE_CODE.sub(lambda match: blank(match[0]), body)
    definitions: dict[str, str] = {}
    links: list[Link] = []

    def add(target: str, offset: int) -> None:
        target = unescape(ESCAPE.sub(r"\1", target))
        if target:
            links.append(Link(target, 1 + body.count("\n", 0, offset)))

    for match in REFERENCE.finditer(visible):
        if not match[1].startswith("^"):
            key = reference_key(body[match.start(1):match.end(1)])
            if key not in definitions:
                definitions[key] = match[2] or match[3] or ""
                add(definitions[key], match.start())
    visible = REFERENCE.sub(lambda match: blank(match[0]), visible)
    prose = list(visible)
    reference_end = 0
    for label in BRACKETS.finditer(visible):
        if label.start() < reference_end:
            continue
        end = label.end(1) + 1
        if destination := INLINE_LINK.match(visible, end):
            add(destination[1] or destination[2] or "", label.start())
            prose[destination.start():destination.end()] = blank(destination[0])
        elif reference := BRACKETS.match(visible, end):
            ref = reference if reference[1] else label
            add(definitions.get(reference_key(body[ref.start(1):ref.end(1)]), ""), label.start())
            reference_end = reference.end(1) + 1
        else:
            add(definitions.get(reference_key(body[label.start(1):label.end(1)]), ""), label.start())

    prose_text = HTML_TAG.sub(lambda match: blank(match[0]), "".join(prose))
    for match in AUTOLINK.finditer(prose_text):
        add(match[1], match.start())
    for match in BARE_URL.finditer(prose_text):
        target = match[0].rstrip("?!.,:*_~")
        excess = target.count(")") - target.count("(")
        trailing = len(target) - len(target.rstrip(")"))
        if excess > 0 and trailing:
            target = target[:-min(excess, trailing)]
        add(target, match.start())
    links.extend(HtmlMarkup(visible).links)
    return sorted(set(links), key=lambda link: (link.line, link.target))


def github_slug(title: str) -> str:
    """Slug from rendered heading text, before suffixes for duplicates."""
    return "".join(
        "-" if char == " " else char
        for char in title.lower()
        if char in "-_ " or unicodedata.category(char)[0] in "LMN"
    )


def heading_text(markup: str, references: set[str]) -> str:
    markup = re.sub(rf"!?{LABEL}{INLINE_LINK.pattern}", r"\1", markup)
    markup = re.sub(
        rf"!?{LABEL}(?:{LABEL})?",
        lambda match: match[1] if reference_key(match[2] or match[1]) in references else match[0],
        markup,
    )
    markup = HTML_TAG.sub("", markup)
    markup = INLINE_CODE.sub(r"\g<code>", markup)
    markup = re.sub(r"(?<!\w)(_+)(\S(?:.*?\S)?)\1(?!\w)", r"\2", markup)
    return unescape(ESCAPE.sub(r"\1", markup)).strip()


def markdown_anchors(markdown: str) -> set[str]:
    body = without_blocks(markdown)
    visible = INLINE_CODE.sub(lambda match: blank(match[0]), body)
    html_anchors = HtmlMarkup(visible).anchors
    references = {reference_key(match[1]) for match in REFERENCE.finditer(visible)}
    headings: set[str] = set()
    next_suffix: dict[str, int] = {}
    previous = ""
    for line in body.splitlines():
        title = ""
        if heading := ATX.match(line):
            title = re.sub(r"(?:^|[ \t]+)#+[ \t]*$", "", heading[1])
        elif previous and SETEXT.fullmatch(line):
            title = previous
        previous = line.strip() if line and not line[0].isspace() and not ATX.match(line) else ""
        if not title:
            continue
        base = github_slug(heading_text(title, references))
        slug = base
        while slug in headings:
            suffix = next_suffix.get(base, 1)
            slug = f"{base}-{suffix}"
            next_suffix[base] = suffix + 1
        headings.add(slug)
    return headings | html_anchors


def local_error(root: Path, source: Path, path: str, fragment: str) -> str | None:
    decoded_path = unquote(path)
    if "\0" in decoded_path:
        return "invalid path"
    if decoded_path.startswith("/"):
        target = root / decoded_path.lstrip("/")
    elif decoded_path:
        target = source.parent / decoded_path
    else:
        target = source
    target = target.resolve()
    if not target.is_relative_to(root):
        return "target is outside the repository"
    if not target.is_file():
        return "file not found"
    if fragment and unquote(fragment) not in file_anchors(target):
        return f"anchor not found: #{unquote(fragment)}"
    return None


@cache
def file_anchors(target: Path) -> set[str]:
    suffix = target.suffix.lower()
    if suffix in {".md", ".markdown"}:
        return markdown_anchors(target.read_text(encoding="utf-8"))
    if suffix in {".htm", ".html", ".svg"}:
        return HtmlMarkup(target.read_text(encoding="utf-8")).anchors
    return set()


# Some documentation hosts answer 403 to the default urllib agent but serve browsers normally.
BROWSER_HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; svetoch-link-check)", "Accept": "text/html,*/*"}


def http_status(url: str) -> int:
    for method in ("HEAD", "GET"):
        try:
            with urlopen(Request(url, method=method, headers=BROWSER_HEADERS), timeout=10) as response:
                return response.status
        except HTTPError as error:
            error.close()
            if method == "GET" or error.code != 405:
                return error.code
    raise AssertionError("HTTP request must return a status or raise")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--online", action="store_true", help="also request external HTTP(S) URLs")
    args = parser.parse_args(argv)
    root = Path(__file__).resolve().parent.parent
    sources = [root / "README.md", root / "CREDITS.md", *sorted((root / "docs").rglob("*.md"))]
    external: dict[str, list[str]] = {}
    errors = 0

    for source in sources:
        for link in parse_links(source.read_text(encoding="utf-8")):
            location = f"{source.relative_to(root)}:{link.line}"
            try:
                url = urlsplit(link.target)
                if url.scheme in {"http", "https"} or (url.netloc and not url.scheme):
                    if args.online:
                        address = url._replace(scheme=url.scheme or "https", fragment="").geturl()
                        external.setdefault(address, []).append(location)
                    continue
                if url.scheme:
                    continue
                error = local_error(root, source, url.path, url.fragment)
            except (OSError, ValueError) as exc:
                error = str(exc)
            if error:
                print(f"{location}: {link.target}: {error}")
                errors += 1

    for url, locations in external.items():
        try:
            code = http_status(url)
            status = f"HTTP {code}"
            errors += not 200 <= code < 400
        except (OSError, ValueError) as exc:
            status = str(exc)
            errors += 1
        print(f"{', '.join(locations)}: {url}: {status}")

    print(f"Checked {len(sources)} Markdown files, {len(external)} HTTP(S) URLs, {errors} errors.")
    return int(errors > 0)


if __name__ == "__main__":
    raise SystemExit(main())
