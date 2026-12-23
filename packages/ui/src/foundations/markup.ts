import type { MsgParts } from "@jetlag/i18n";

// Message markup (05 §15.2) as a tree, for rendering.

export type MarkupNode =
  | { readonly type: "text"; readonly value: string }
  | {
    readonly type: "markup";
    readonly name: string;
    readonly options: Readonly<Record<string, unknown>>;
    readonly children: readonly MarkupNode[];
  };

/**
 * Builds a tree from message parts. Open and close markup nest. A close with
 * no open is ignored, and an open that is never closed ends with the message.
 * A standalone placeholder is a leaf with no children.
 */
export function markupTree(parts: MsgParts): MarkupNode[] {
  const root: MarkupNode[] = [];
  const stack: { name: string; children: MarkupNode[] }[] = [];
  const current = () => stack[stack.length - 1]?.children ?? root;
  const finish = (name: string, options: Record<string, unknown>) => {
    const open = stack.pop()!;
    current().push({
      type: "markup",
      name,
      options,
      children: open.children,
    });
  };
  const openOptions = new Map<object, Record<string, unknown>>();

  for (const part of parts) {
    if (part.type === "text") {
      current().push({ type: "text", value: part.value });
    } else if (part.kind === "standalone") {
      current().push({
        type: "markup",
        name: part.name,
        options: part.options ?? {},
        children: [],
      });
    } else if (part.kind === "open") {
      const entry = { name: part.name, children: [] as MarkupNode[] };
      openOptions.set(entry, { ...part.options });
      stack.push(entry);
    } else {
      const index = stack.findLastIndex((e) => e.name === part.name);
      if (index < 0) continue;
      // Close anything left open inside it.
      while (stack.length - 1 > index) {
        const inner = stack[stack.length - 1]!;
        finish(inner.name, openOptions.get(inner) ?? {});
      }
      const entry = stack[stack.length - 1]!;
      finish(entry.name, openOptions.get(entry) ?? {});
    }
  }
  while (stack.length > 0) {
    const entry = stack[stack.length - 1]!;
    finish(entry.name, openOptions.get(entry) ?? {});
  }
  return root;
}
