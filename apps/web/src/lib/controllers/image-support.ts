// What this browser can decode, found out by decoding. A 1 x 1 AVIF is asked
// of the browser once; a browser that cannot decode it fires `onerror`.

/** A 1 x 1 AVIF. */
export const AVIF_PIXEL =
  "data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQAMAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAAB9tZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A=";

/** Whether `Image` decodes AVIF. Resolves `false` where there is no `Image`. */
export function detectAvif(
  make: () => HTMLImageElement | undefined = () =>
    typeof Image === "undefined" ? undefined : new Image(),
): Promise<boolean> {
  return new Promise((resolve) => {
    const image = make();
    if (image === undefined) return resolve(false);
    image.onload = () => resolve(image.width > 0);
    image.onerror = () => resolve(false);
    image.src = AVIF_PIXEL;
  });
}
