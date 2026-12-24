import type { RichBlock, RichInline } from "./feed.ts";

// Helpers for the rendered message tree (03 §6.2). Nothing here builds HTML:
// the components render the tree with elements of their own.

/**
 * Links the server accepts are http, https and mailto (SRV-11). The check is
 * repeated here because the tree is data from the network: a link with any
 * other scheme renders as plain text.
 */
export function safeHref(href: string): string | undefined {
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:" ||
        url.protocol === "mailto:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a link leaves the app, so it opens in a new context. */
export function isExternal(href: string): boolean {
  return !href.startsWith("mailto:");
}

export function inlineText(inlines: readonly RichInline[]): string {
  let out = "";
  for (const inline of inlines) {
    switch (inline.t) {
      case "text":
      case "code":
        out += inline.v;
        break;
      case "br":
        out += "\n";
        break;
      case "strong":
      case "em":
      case "strike":
      case "link":
        out += inlineText(inline.c);
        break;
    }
  }
  return out;
}

/** The plain text of a message: for copying, replies and reading aloud. */
export function blocksText(blocks: readonly RichBlock[]): string {
  return blocks.map((block) => {
    if (block.t === "p") return inlineText(block.c);
    return block.items.map((item, i) =>
      `${block.t === "ol" ? `${i + 1}.` : "-"} ${inlineText(item)}`
    ).join("\n");
  }).join("\n");
}

/** A tree for plain text with line breaks: the shape the server would make. */
export function plainBlocks(text: string): RichBlock[] {
  return text.split(/\n{2,}/).map((paragraph) => {
    const inlines: RichInline[] = [];
    paragraph.split("\n").forEach((line, i) => {
      if (i > 0) inlines.push({ t: "br" });
      if (line !== "") inlines.push({ t: "text", v: line });
    });
    return { t: "p", c: inlines };
  });
}
