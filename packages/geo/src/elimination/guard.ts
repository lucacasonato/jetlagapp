// A runtime guard behind the types. The input types have no place for hider
// data, but a request that crosses a worker boundary is untyped data. This
// rejects any key that names the hider, so a caller that smuggles one in
// through a cast or a JSON blob fails loudly instead of being ignored.

const HIDER_KEY = /^hider/i;

/** Throws `TypeError` when an object in `value` has a key starting with "hider". */
export function assertNoHiderData(value: unknown, path = "input"): void {
  if (typeof value !== "object" || value === null) return;
  if (ArrayBuffer.isView(value)) return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoHiderData(v, `${path}[${i}]`));
    return;
  }
  for (const [key, v] of Object.entries(value)) {
    if (HIDER_KEY.test(key)) {
      throw new TypeError(
        `${path}.${key}: the elimination engine does not accept hider data`,
      );
    }
    assertNoHiderData(v, `${path}.${key}`);
  }
}
