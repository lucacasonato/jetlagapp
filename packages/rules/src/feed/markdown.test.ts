import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  MAX_TEXT_LENGTH,
  parseMarkdown,
  plainText,
  serialize,
} from "./markdown.ts";

const ok = (source: string) => {
  const r = parseMarkdown(source);
  if (!r.ok) throw new Error(`refused: ${r.problem}`);
  return r;
};
const problem = (source: string) => {
  const r = parseMarkdown(source);
  if (r.ok) throw new Error("expected a refusal");
  return r.problem;
};

describe("the subset", () => {
  test("bold, italic, strike and code", () => {
    expect(ok("**a** *b* ~~c~~ `d`").blocks).toEqual([{
      t: "p",
      c: [
        { t: "strong", c: [{ t: "text", v: "a" }] },
        { t: "text", v: " " },
        { t: "em", c: [{ t: "text", v: "b" }] },
        { t: "text", v: " " },
        { t: "strike", c: [{ t: "text", v: "c" }] },
        { t: "text", v: " " },
        { t: "code", v: "d" },
      ],
    }]);
  });

  test("nesting and line breaks", () => {
    const r = ok("**bold _it_**\nnext line");
    expect(r.blocks).toEqual([{
      t: "p",
      c: [
        {
          t: "strong",
          c: [{ t: "text", v: "bold " }, {
            t: "em",
            c: [{ t: "text", v: "it" }],
          }],
        },
        { t: "br" },
        { t: "text", v: "next line" },
      ],
    }]);
  });

  test("lists", () => {
    const r = ok("- one\n- two\n\n1. a\n2. b");
    expect(r.blocks.map((b) => b.t)).toEqual(["ul", "ol"]);
    expect(r.text).toBe("- one\n- two\n\n1. a\n2. b");
  });

  test("links: explicit, bare and mailto", () => {
    const r = ok(
      "see [the map](https://example.com/a?b=1) or https://example.org/x.",
    );
    const p = r.blocks[0]!;
    expect(p.t === "p" && p.c.filter((n) => n.t === "link")).toEqual([
      {
        t: "link",
        href: "https://example.com/a?b=1",
        c: [{ t: "text", v: "the map" }],
      },
      {
        t: "link",
        href: "https://example.org/x",
        c: [{ t: "text", v: "https://example.org/x" }],
      },
    ]);
    expect(ok("[me](mailto:a@b.example)").blocks[0]).toMatchObject({ t: "p" });
  });

  test("everything else is literal text", () => {
    const r = ok(
      "# not a heading\n> not a quote\n![x](y) 1 * 2 * 3 snake_case_name",
    );
    expect(plainText(r.blocks)).toBe(
      "# not a heading > not a quote ![x](y) 1 * 2 * 3 snake_case_name",
    );
    // The canonical form keeps it that way for any other renderer.
    expect(r.text).toContain("\\# not a heading");
    expect(r.text).toContain("\\> not a quote");
    expect(r.text).toContain("!\\[x\\](y)");
  });

  test("an unclosed mark stays text", () => {
    expect(plainText(ok("**oops and `tick").blocks)).toBe("**oops and `tick");
  });
});

describe("what is refused", () => {
  test("raw HTML", () => {
    for (
      const s of [
        "<b>x</b>",
        "hello <script>alert(1)</script>",
        "<!-- hi -->",
        "a <img src=x onerror=y>",
        "<?php",
        "</div>",
      ]
    ) expect(problem(s)).toBe("html");
  });

  test("a less-than sign that starts no tag is fine", () => {
    expect(plainText(ok("a < b and 3<4").blocks)).toBe("a < b and 3<4");
  });

  test("links with another scheme, credentials or no host", () => {
    for (
      const s of [
        "[x](javascript:alert(1))",
        "[x](JaVaScRiPt:alert(1))",
        "[x](data:text/html;base64,AAAA)",
        "[x](file:///etc/passwd)",
        "[x](https://bank.example@evil.example/)",
        "[x](https://)",
        "[x](ftp://example.com)",
        "[x](mailto:nobody)",
      ]
    ) expect(problem(s), s).toBe("unsafe_link");
  });

  test("a bracket pair that is not a link is text", () => {
    expect(plainText(ok("[1](2) and [a] (b)").blocks)).toBe(
      "[1](2) and [a] (b)",
    );
  });

  test("a bare javascript: or data: URL is plain text, never a link", () => {
    const r = ok("javascript:alert(1) data:text/html,x");
    expect(JSON.stringify(r.blocks)).not.toContain('"link"');
  });

  test("empty, too long, control characters, too deep", () => {
    expect(problem("   \n ")).toBe("empty");
    expect(problem("a".repeat(MAX_TEXT_LENGTH + 1))).toBe("too_long");
    expect(ok("a".repeat(MAX_TEXT_LENGTH)).blocks).toHaveLength(1);
    expect(problem("a\u0000b")).toBe("invalid_characters");
    expect(problem("a\u202eb")).toBe("invalid_characters");
    expect(problem("**a ~~b *c _d_ c* b~~ a**")).toBe("too_complex");
    expect(problem(Array.from({ length: 101 }, () => "x").join("\n\n"))).toBe(
      "too_complex",
    );
  });

  test("text counts code points, not UTF-16 units", () => {
    expect(ok("😀".repeat(MAX_TEXT_LENGTH)).blocks).toHaveLength(1);
    expect(problem("😀".repeat(MAX_TEXT_LENGTH + 1))).toBe("too_long");
  });
});

describe("the canonical form", () => {
  test("parsing it again gives the same blocks", () => {
    // Pieces are separated by spaces or newlines. Directly adjacent marks
    // (`*a***b**`) are ambiguous in the text form, so the tree is what clients
    // render, never a second parse of the canonical text.
    const piece = fc.constantFrom(
      "word",
      "snake_case",
      "**bold**",
      "*it*",
      "_it_",
      "~~gone~~",
      "`code`",
      "[a link](https://example.com/x)",
      "https://example.org/y",
      "\\*star",
      "# head",
      "> quote",
      "- item",
      "1. item",
      "-",
      "3)",
      "a<b",
      "![img](x)",
      "**a *b* c**",
    );
    fc.assert(
      fc.property(
        fc.array(fc.tuple(piece, fc.constantFrom(" ", "\n", "\n\n")), {
          minLength: 1,
          maxLength: 8,
        }),
        (parts) => {
          const first = parseMarkdown(
            parts.map(([p, sep]) => p + sep).join(""),
          );
          fc.pre(first.ok);
          if (!first.ok) return;
          const second = parseMarkdown(first.text);
          expect(second.ok).toBe(true);
          if (second.ok) {
            expect(second.blocks).toEqual(first.blocks);
            expect(second.text).toBe(first.text);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });

  test("serialize escapes list-like starts and markers", () => {
    const r = ok("\\- not a list\n1\\. nor this");
    expect(r.blocks.map((b) => b.t)).toEqual(["p"]);
    expect(serialize(r.blocks)).toBe("\\- not a list\n1\\. nor this");
  });
});
