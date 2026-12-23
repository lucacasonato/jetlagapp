// Typeahead for menus and listboxes (04 §5.3): typing letters moves to the
// next entry whose text starts with them.

/**
 * The index to move to, or -1 when nothing matches. Typing one letter
 * repeatedly cycles through the entries that start with it. Disabled entries
 * are `undefined` and never match.
 */
export function typeaheadIndex(
  labels: readonly (string | undefined)[],
  current: number,
  buffer: string,
  locale: string,
): number {
  const needle = buffer.toLocaleLowerCase(locale);
  if (needle === "") return -1;
  const repeated = [...needle].every((char) => char === needle[0]);
  const from = repeated ? current + 1 : Math.max(current, 0);
  const query = repeated ? needle[0]! : needle;
  const count = labels.length;
  for (let offset = 0; offset < count; offset++) {
    const index = (from + offset) % count;
    const label = labels[index];
    if (
      label !== undefined && label.toLocaleLowerCase(locale).startsWith(query)
    ) {
      return index;
    }
  }
  return -1;
}
