type TokenKind = "prompt" | "continuation" | "keyword" | "number" | "string" | "call" | "comment" | "text";

interface PythonToken {
  readonly kind: TokenKind;
  readonly text: string;
}

const KEYWORDS = new Set(
  "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(" "),
);

const STRINGS = [
  /"""(?:\\[\s\S]|(?!""")[^\\])*(?:"""|$)/,
  /'''(?:\\[\s\S]|(?!''')[^\\])*(?:'''|$)/,
  /"(?:\\[^\n]|[^"\\\n])*"?/,
  /'(?:\\[^\n]|[^'\\\n])*'?/,
].map((pattern) => pattern.source).join("|");
const STRING_PREFIX = /(?:[rR]?[bBfFtT]|[bBfFtT]?[rR]|[uU])?/;
const LEXEMES = new RegExp([
  /(?<comment>#[^\n]*)/.source,
  `(?<string>${STRING_PREFIX.source}(?:${STRINGS}))`,
  /(?<number>0(?:[xX](?:_?[\da-fA-F])+|[oO](?:_?[0-7])+|[bB](?:_?[01])+)|(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?[jJ]?)/.source,
  /(?<identifier>[_\p{ID_Start}][_\p{ID_Continue}]*)(?=(?<call>[ \t]*\()|)/u.source,
].join("|"), "gu");

export function tokenizePython(source: string): PythonToken[] {
  const tokens: PythonToken[] = [{ kind: "prompt", text: ">>> " }];
  const append = (kind: TokenKind, text: string): void => {
    let start = 0;
    for (let end = text.indexOf("\n"); end !== -1; end = text.indexOf("\n", start)) {
      tokens.push({ kind, text: text.slice(start, end + 1) }, { kind: "continuation", text: "... " });
      start = end + 1;
    }
    if (start < text.length) tokens.push({ kind, text: text.slice(start) });
  };
  let offset = 0;
  for (const match of source.matchAll(LEXEMES)) {
    const { comment, string, number, identifier, call } = match.groups!;
    const kind = comment !== undefined ? "comment" : string !== undefined ? "string" : number !== undefined ? "number"
      : KEYWORDS.has(identifier) ? "keyword" : call !== undefined ? "call" : "text";
    append("text", source.slice(offset, match.index));
    append(kind, match[0]);
    offset = match.index + match[0].length;
  }
  append("text", source.slice(offset));
  return tokens;
}
