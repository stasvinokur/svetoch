from urllib.error import HTTPError

import pytest

from tools import check_links
from tools.check_links import Link, github_slug, local_error, markdown_anchors, parse_links


def test_parses_relative_links_images_anchors_and_external_urls():
    markdown = r"""[guide](docs/guide.md#раздел) and [here](#текущий)
![image](docs/picture.png "Caption")
[spaces](<docs/two words.md>)
[parens](docs/part(2).md)
[escaped](docs/part\(3\).md)
[site](https://example.org/?a=1&amp;b=2)
<https://example.org/another>
[![thumbnail](thumb.png)](full.png)
<a href="extra.md"><img src="preview.png" alt="Preview"></a>
See (https://example.org/part(3)).
"""
    assert parse_links(markdown) == [
        Link("#текущий", 1),
        Link("docs/guide.md#раздел", 1),
        Link("docs/picture.png", 2),
        Link("docs/two words.md", 3),
        Link("docs/part(2).md", 4),
        Link("docs/part(3).md", 5),
        Link("https://example.org/?a=1&b=2", 6),
        Link("https://example.org/another", 7),
        Link("full.png", 8),
        Link("thumb.png", 8),
        Link("extra.md", 9),
        Link("preview.png", 9),
        Link("https://example.org/part(3)", 10),
    ]


def test_parses_reference_links_and_images():
    markdown = """[manual][DOC] and ![badge][]
[doc]

[doc]: guide.md#practice "Manual"
[badge]: <media/badge.png>
"""
    assert parse_links(markdown) == [
        Link("guide.md#practice", 1),
        Link("media/badge.png", 1),
        Link("guide.md#practice", 2),
        Link("guide.md#practice", 4),
        Link("media/badge.png", 5),
    ]


def test_ignores_comment_and_code_syntax_and_keeps_line_numbers():
    markdown = """[first](first.md) <!-- [ignored](hidden.md)
## Hidden
<img src="hidden.png">
--> [second](second.md)
```md
<!-- [code](example.md)
## Code
```
~~~html
<a href="hidden.md">Code</a>
~~~
`<!--` and `[inline](example.md)`
## Visible
[third](#visible)
"""
    assert parse_links(markdown) == [
        Link("first.md", 1),
        Link("second.md", 4),
        Link("#visible", 14),
    ]
    assert markdown_anchors(markdown) == {"visible"}


@pytest.mark.parametrize(
    ("title", "slug"),
    [
        ("Как сделано: люди и ИИ", "как-сделано-люди-и-ии"),
        ("Что здесь «движок»", "что-здесь-движок"),
        ("Ёж, Δ0 – GPU!", "ёж-δ0--gpu"),
        ("Two  spaces and_a-hyphen", "two--spaces-and_a-hyphen"),
    ],
)
def test_github_slug(title, slug):
    assert github_slug(title) == slug


def test_duplicate_headings_rendered_text_and_custom_anchors():
    markdown = """## Замеры
## Замеры
## Замеры ##
## Замеры-1
### **Код** и `snake_case()`
### [Ссылка](<docs/other.md>)
### [Документация][Doc]

Нижнее подчёркивание
--------------------

<a id="custom-anchor"></a>
[doc]: docs/guide.md
"""
    assert markdown_anchors(markdown) == {
        "замеры", "замеры-1", "замеры-2", "замеры-1-1",
        "код-и-snake_case", "ссылка", "документация", "нижнее-подчёркивание", "custom-anchor",
    }


def test_resolves_local_files_and_encoded_fragments(tmp_path):
    source = tmp_path / "README.md"
    source.write_text("# Начало\n", encoding="utf-8")
    target = tmp_path / "guide book.md"
    target.write_text("# Итог\n", encoding="utf-8")

    assert local_error(tmp_path, source, "guide%20book.md", "%D0%B8%D1%82%D0%BE%D0%B3") is None
    assert local_error(tmp_path, source, "", "начало") is None
    assert local_error(tmp_path, source, "", "утро") == "anchor not found: #утро"
    assert local_error(tmp_path, source, "missing.svg", "") == "file not found"
    assert local_error(tmp_path, source, "../outside.md", "") == "target is outside the repository"


@pytest.mark.parametrize(
    ("head_status", "get_status", "methods", "expected"),
    [
        (204, 200, ["HEAD"], 204),
        (404, 200, ["HEAD"], 404),
        (405, 200, ["HEAD", "GET"], 200),
        (405, 403, ["HEAD", "GET"], 403),
    ],
)
def test_online_request_falls_back_only_after_405(monkeypatch, head_status, get_status, methods, expected):
    calls = []
    address = "https://example.org/page"

    class Response:
        def __init__(self, status):
            self.status = status

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    def request_url(request, *, timeout):
        assert timeout == 10
        assert request.full_url == address
        calls.append(request.method)
        status = head_status if request.method == "HEAD" else get_status
        if status >= 400:
            raise HTTPError(address, status, "test response", None, None)
        return Response(status)

    monkeypatch.setattr(check_links, "urlopen", request_url)

    assert check_links.http_status(address) == expected
    assert calls == methods
