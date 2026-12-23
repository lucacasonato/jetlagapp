// Helpers shared by the Swift and Kotlin emitters.

export interface TreeNode {
  /** Dotted path of the token, when this node is a token. */
  key?: string;
  children: Map<string, TreeNode>;
}

/** Nests dotted token paths. The leading `wp` segment is dropped. */
export function buildTree(keys: string[]): TreeNode {
  const root: TreeNode = { children: new Map() };
  for (const key of keys) {
    const segs = key.split(".").slice(1);
    let node = root;
    for (const seg of segs) {
      let next = node.children.get(seg);
      if (!next) {
        next = { children: new Map() };
        node.children.set(seg, next);
      }
      node = next;
    }
    node.key = key;
  }
  return root;
}

/** A group of type tokens that make one text style (size, line, weight, family, ...). */
export function isTextStyleGroup(node: TreeNode): boolean {
  return node.key === undefined &&
    ["size", "line", "weight", "family"].every((k) =>
      node.children.get(k)?.key !== undefined
    );
}

export function hexRgba(hex: string): string {
  const m = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(hex);
  if (!m) throw new Error(`Unsupported colour ${hex}`);
  return `${m[1]}${m[2] ?? "FF"}`;
}

/** Hex string as 0xAARRGGBB digits. */
export function hexArgb(hex: string): string {
  const rgba = hexRgba(hex);
  return `${rgba.slice(6)}${rgba.slice(0, 6)}`.toUpperCase();
}

export function tokenUnit(v: unknown): number {
  if (typeof v === "object" && v !== null && "value" in v) {
    return (v as { value: number }).value;
  }
  throw new Error(`Bad dimension ${JSON.stringify(v)}`);
}

export const num = (n: number): string => String(n);

const startsWithDigit = (s: string): boolean => /^[0-9]/.test(s);

export const pascal = (seg: string, numericPrefix: string): string =>
  startsWithDigit(seg)
    ? `${numericPrefix}${seg}`
    : seg.charAt(0).toUpperCase() + seg.slice(1);

export const camel = (seg: string, numericPrefix: string): string =>
  startsWithDigit(seg)
    ? `${numericPrefix}${seg}`
    : seg.charAt(0).toLowerCase() + seg.slice(1);
