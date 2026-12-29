import type { TextContent } from "../msg.ts";

// What the media viewer shows (04 §5.3). An item carries the picture or video
// and the words around it, and nothing else: no file name, size, time or
// place. Metadata is stripped before upload (D6), and the viewer has no
// field to show it in.

export type MediaKind = "image" | "video";

export interface MediaItem {
  readonly id: string;
  readonly kind: MediaKind;
  /** The address of the file the server made for this viewer. */
  readonly src: string;
  /**
   * A picture that is on screen already (the feed's), drawn blurred until
   * `src` has loaded, so opening a picture never shows a blank. An item with
   * a `placeholder` may have an empty `src` while the file loads.
   */
  readonly placeholder?: string | undefined;
  /** A still for a video. */
  readonly poster?: string | undefined;
  /** What the picture shows. Required: it is the text for screen readers. */
  readonly alt: TextContent;
  readonly caption?: TextContent | undefined;
  /**
   * The viewer is not allowed to see this item yet (a hider's photo before it
   * is revealed, say). Its address, alt text and caption are never drawn, so
   * nothing about it reaches the page.
   */
  readonly withheld?: boolean | undefined;
}
