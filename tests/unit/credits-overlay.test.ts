import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { creditLink } from "@ui/credits/credits-overlay";

beforeEach(() => {
  vi.stubGlobal("document", {
    createElement: (tagName: string) => ({ tagName }),
    createTextNode: (textContent: string) => ({ textContent }),
  });
});
afterEach(() => vi.unstubAllGlobals());

test.each(["https://example.org/page", "http://example.org/page"])("links to %s", (url) => {
  expect(creditLink({ label: "Документация", url })).toEqual({
    tagName: "a", textContent: "Документация", href: url, target: "_blank", rel: "noopener noreferrer",
  });
});

test.each(["java\nscript:0", "data:text/html,content", "file:///credits.html", "//example.org", "/credits", "https://"])(
  "renders plain text for %s", (url) => {
    expect(creditLink({ label: "Документация", url })).toEqual({ textContent: "Документация" });
  },
);
