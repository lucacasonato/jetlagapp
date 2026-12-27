/** From this width (in rem, so the font scale moves it) a screen may be one page of sections (03 §4.2). */
export const WIDE_FROM_REM = 56;

/**
 * Calls `onChange` with whether `element` is wide now and whenever that
 * changes. It measures the element, not the window: the side navigation takes
 * its share first. Returns the function that stops listening.
 */
export function watchWide(
  element: HTMLElement,
  onChange: (wide: boolean) => void,
  /** The width in rem from which it is wide. */
  fromRem: number = WIDE_FROM_REM,
): () => void {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) ||
    16;
  let last: boolean | undefined;
  const update = () => {
    const wide = element.clientWidth / rem >= fromRem;
    if (wide !== last) {
      last = wide;
      onChange(wide);
    }
  };
  update();
  const observer = new ResizeObserver(update);
  observer.observe(element);
  return () => observer.disconnect();
}
