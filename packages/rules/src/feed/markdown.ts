// The markdown subset of chat messages (03 §6.2): **bold**, *italic*,
// ~~strike~~, `code`, links, lists and line breaks. The server parses every
// message into blocks and keeps the canonical text, so clients render a
// validated tree and never feed raw user text to a markdown renderer.
//
// Nothing else has a meaning. Raw HTML is refused, links must be http, https
// or mailto, and every other markdown character is kept as literal text
// (escaped in the canonical form).

export type Inline =
  | { t: "text"; v: string }
  | { t: "strong" | "em" | "strike"; c: readonly Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: readonly Inline[] }
  | { t: "br" };

export type Block =
  | { t: "p"; c: readonly Inline[] }
  | { t: "ul" | "ol"; items: readonly (readonly Inline[])[] };

/** Why a text was refused. The rules turn these into `error.feed_text_*`. */
export type MarkdownProblem =
  | "empty"
  | "too_long"
  | "invalid_characters"
  | "html"
  | "unsafe_link"
  | "too_complex";

export type MarkdownResult =
  | {
    ok: true;
    blocks: readonly Block[];
    /**
     * The message in canonical form. Parsing it again gives the same blocks,
     * except for marks written directly against each other (`*a***b**`).
     */
    text: string;
  }
  | { ok: false; problem: MarkdownProblem };

/** Characters (code points) per message. */
export const MAX_TEXT_LENGTH = 4000;
const MAX_BLOCKS = 100;
const MAX_LIST_ITEMS = 100;
const MAX_DEPTH = 3;
const MAX_LINK_LENGTH = 2048;

/**
 * Control characters (a tab and a line break are fine in a message) and the
 * bidirectional overrides that reorder text on screen. Checked by code point,
 * so the source holds no invisible characters.
 */
export function hasControl(text: string, allowLayout: boolean): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (allowLayout && (c === 0x09 || c === 0x0a)) continue;
    if (c < 0x20 || c === 0x7f) return true;
    if ((c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) {
      return true;
    }
  }
  return false;
}

class Refused extends Error {
  readonly problem: MarkdownProblem;
  constructor(problem: MarkdownProblem) {
    super(problem);
    this.problem = problem;
  }
}

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const isSpace = (ch: string | undefined) => ch === undefined || /\s/u.test(ch);
const isWord = (ch: string | undefined) =>
  ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/** The index of the closing `delim` after `from`, or -1. Skips escapes and code spans. */
function findClose(src: string, from: number, delim: string): number {
  for (let i = from; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end === -1) continue;
      i = end;
      continue;
    }
    if (!src.startsWith(delim, i)) continue;
    if (delim.length === 1 && src[i + 1] === delim) {
      // `**` inside `*...*`: not ours.
      i++;
      continue;
    }
    return i;
  }
  return -1;
}

/**
 * `null` when `raw` is not a link target the subset knows. Throws for a scheme
 * it refuses. (No `URL` class: the rules also run where there is none.)
 */
function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (href === "" || /[\s<>"]/u.test(href) || hasControl(href, false)) {
    return null;
  }
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(href);
  if (scheme === null) return null;
  if (href.length > MAX_LINK_LENGTH) throw new Refused("unsafe_link");
  const name = scheme[1]!.toLowerCase();
  if (name === "mailto") {
    if (!/^mailto:[^\s@/?#]+@[^\s@/?#]+\.[^\s@/?#]+(\?\S*)?$/i.test(href)) {
      throw new Refused("unsafe_link");
    }
    return href;
  }
  if (name !== "http" && name !== "https") throw new Refused("unsafe_link");
  const parts = /^https?:\/\/([^/?#]*)/i.exec(href);
  const authority = parts?.[1] ?? "";
  // `https://bank.example@evil.example` hides the real host.
  if (authority.includes("@")) throw new Refused("unsafe_link");
  if (
    !/^[\p{L}\p{N}.-]+(:\d{1,5})?$|^\[[0-9a-fA-F:.]+\](:\d{1,5})?$/u.test(
      authority,
    )
  ) {
    throw new Refused("unsafe_link");
  }
  return href;
}

const URL_START = /^https?:\/\//i;
const TRAILING = /[.,;:!?'")\]]+$/;

function inlines(src: string, depth: number, inLink: boolean): Inline[] {
  if (depth > MAX_DEPTH) throw new Refused("too_complex");
  const out: Inline[] = [];
  let text = "";
  const flush = () => {
    if (text !== "") out.push({ t: "text", v: text });
    text = "";
  };

  for (let i = 0; i < src.length;) {
    const ch = src[i]!;
    const rest = src.slice(i);

    if (ch === "\\" && i + 1 < src.length && PUNCTUATION.test(src[i + 1]!)) {
      text += src[i + 1];
      i += 2;
      continue;
    }
    if (ch === "<" && /^<[A-Za-z/!?]/.test(rest)) throw new Refused("html");
    if (ch === "\n") {
      flush();
      out.push({ t: "br" });
      i++;
      continue;
    }

    if (ch === "`") {
      const end = src.indexOf("`", i + 1);
      if (end > i + 1 && !src.slice(i + 1, end).includes("\n")) {
        flush();
        out.push({ t: "code", v: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (ch === "[" && !inLink) {
      const link = linkAt(src, i, depth);
      if (link !== null) {
        flush();
        out.push(link.node);
        i = link.end;
        continue;
      }
    }

    if (!inLink && (ch === "h" || ch === "H") && URL_START.test(rest)) {
      const before = src[i - 1];
      if (before === undefined || !isWord(before)) {
        const raw = /^\S+/u.exec(rest)![0];
        // `<` would start HTML, so it ends a bare link too.
        const cut = raw.search(/[<>]/);
        const candidate = (cut === -1 ? raw : raw.slice(0, cut)).replace(
          TRAILING,
          "",
        );
        const href = safeHref(candidate);
        if (href !== null) {
          flush();
          out.push({
            t: "link",
            href,
            c: [{ t: "text", v: candidate }],
          });
          i += candidate.length;
          continue;
        }
      }
    }

    const marks: readonly (readonly [string, "strong" | "strike" | "em"])[] = [
      ["**", "strong"],
      ["~~", "strike"],
      ["*", "em"],
      ["_", "em"],
    ];
    let matched = false;
    for (const [delim, t] of marks) {
      if (!src.startsWith(delim, i)) continue;
      // `***` and `___` are not in the subset: the extra marks stay text.
      if (delim.length === 1 && src[i + 1] === delim) continue;
      if (delim === "_" && isWord(src[i - 1])) continue;
      const close = findClose(src, i + delim.length, delim);
      if (close === -1) continue;
      const inner = src.slice(i + delim.length, close);
      if (inner === "" || isSpace(inner[0]) || isSpace(inner.at(-1))) continue;
      if (delim === "_" && isWord(src[close + 1])) continue;
      flush();
      out.push({ t, c: inlines(inner, depth + 1, inLink) });
      i = close + delim.length;
      matched = true;
      break;
    }
    if (matched) continue;

    text += ch;
    i++;
  }
  flush();
  return out;
}

/** `[label](target)` at `start`, if it is one. */
function linkAt(
  src: string,
  start: number,
  depth: number,
): { node: Inline; end: number } | null {
  let level = 0;
  let close = -1;
  for (let i = start; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === "\\") {
      i++;
    } else if (ch === "[") {
      level++;
    } else if (ch === "]" && --level === 0) {
      close = i;
      break;
    }
  }
  if (close === -1 || src[close + 1] !== "(") return null;
  const end = src.indexOf(")", close + 2);
  if (end === -1) return null;
  const target = src.slice(close + 2, end);
  const href = safeHref(target);
  if (href === null) return null;
  const label = src.slice(start + 1, close);
  if (label.trim() === "") return null;
  return {
    node: { t: "link", href, c: inlines(label, depth + 1, true) },
    end: end + 1,
  };
}

const UL = /^ {0,3}[-*+][ \t]+(.*)$/;
const OL = /^ {0,3}\d{1,9}[.)][ \t]+(.*)$/;

function blocksOf(src: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { t: "ul" | "ol"; items: Inline[][] } | null = null;
  const endPara = () => {
    if (para.length > 0) {
      blocks.push({ t: "p", c: inlines(para.join("\n"), 0, false) });
    }
    para = [];
  };
  const endList = () => {
    if (list !== null) blocks.push(list);
    list = null;
  };

  for (const line of src.split("\n")) {
    if (line.trim() === "") {
      endPara();
      endList();
      continue;
    }
    const ul = UL.exec(line);
    const ol = ul === null ? OL.exec(line) : null;
    const item = ul ?? ol;
    if (item !== null) {
      endPara();
      const kind = ul === null ? "ol" : "ul";
      if (list !== null && list.t !== kind) endList();
      list ??= { t: kind, items: [] };
      if (list.items.length >= MAX_LIST_ITEMS) throw new Refused("too_complex");
      list.items.push(inlines(item[1]!.trim(), 0, false));
      continue;
    }
    endList();
    para.push(line.trimEnd());
  }
  endPara();
  endList();
  if (blocks.length > MAX_BLOCKS) throw new Refused("too_complex");
  return blocks;
}

/** Parses and checks `source` against the subset. */
export function parseMarkdown(source: string): MarkdownResult {
  try {
    const src = source.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
    if (src === "") return { ok: false, problem: "empty" };
    if ([...src].length > MAX_TEXT_LENGTH) {
      return { ok: false, problem: "too_long" };
    }
    if (hasControl(src, true)) {
      return { ok: false, problem: "invalid_characters" };
    }
    const blocks = blocksOf(src);
    if (blocks.length === 0) return { ok: false, problem: "empty" };
    return { ok: true, blocks, text: serialize(blocks) };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, problem: error.problem };
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Canonical text

const ESCAPED = /[\\`*_~[\]<>]/g;

function escapeText(value: string, lineStart: boolean): string {
  let out = value.replace(ESCAPED, "\\$&");
  if (lineStart) {
    // A line that starts like a list item or a heading would change meaning.
    out = out.replace(/^(\s*)([-+#])/, "$1\\$2")
      .replace(/^(\s*\d{1,9})([.)])/, "$1\\$2");
  }
  return out;
}

function inlineText(nodes: readonly Inline[], start: boolean): string {
  let out = "";
  let atLineStart = start;
  for (const node of nodes) {
    switch (node.t) {
      case "text":
        out += escapeText(node.v, atLineStart);
        break;
      case "br":
        out += "\n";
        atLineStart = true;
        continue;
      case "code": {
        // The span must not contain its own delimiter.
        const fence = node.v.includes("`") ? "``" : "`";
        out += `${fence}${node.v}${fence}`;
        break;
      }
      case "strong":
        out += `**${inlineText(node.c, false)}**`;
        break;
      case "em":
        out += `*${inlineText(node.c, false)}*`;
        break;
      case "strike":
        out += `~~${inlineText(node.c, false)}~~`;
        break;
      case "link":
        out += `[${inlineText(node.c, false)}](${node.href})`;
        break;
    }
    atLineStart = false;
  }
  return out;
}

/** The canonical text of blocks. */
export function serialize(blocks: readonly Block[]): string {
  return blocks.map((block) => {
    if (block.t === "p") return inlineText(block.c, true);
    return block.items.map((item, i) =>
      `${block.t === "ul" ? "-" : `${i + 1}.`} ${inlineText(item, false)}`
    ).join("\n");
  }).join("\n\n");
}

/** The text with all formatting removed. For previews and push text. */
export function plainText(blocks: readonly Block[]): string {
  const flat = (nodes: readonly Inline[]): string =>
    nodes.map((n) => {
      switch (n.t) {
        case "text":
        case "code":
          return n.v;
        case "br":
          return " ";
        case "link":
        case "strong":
        case "em":
        case "strike":
          return flat(n.c);
      }
    }).join("");
  return blocks.map((b) =>
    b.t === "p" ? flat(b.c) : b.items.map(flat).join(" ")
  ).join(" ");
}
