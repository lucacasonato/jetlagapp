// Pictures for the media stories: abstract shapes drawn in SVG, as data
// addresses, so no story fetches anything and no real photo is in the repo.

import { fixturePictures } from "@jetlag/fixtures";
import { flowMessages } from "@jetlag/fixtures/messages";
import type { MediaItem } from "./media.ts";

/** Two pictures, a clip that cannot play (no network in stories) and one withheld. */
export function storyMedia(): MediaItem[] {
  const { platform, tram } = fixturePictures();
  return [
    {
      id: "platform",
      kind: "image",
      src: platform,
      alt: flowMessages.media.altPlatform,
      caption: flowMessages.media.captionPlatform,
    },
    {
      id: "tram",
      kind: "image",
      src: tram,
      alt: flowMessages.media.altTram,
      caption: flowMessages.media.captionTram,
    },
    {
      id: "clip",
      kind: "video",
      src: "data:video/webm;base64,",
      poster: tram,
      alt: flowMessages.media.altClip,
    },
    {
      id: "hidden",
      kind: "image",
      // Never drawn: the viewer does not render a withheld item.
      src: platform,
      alt: flowMessages.media.altWithheld,
      caption: flowMessages.media.captionWithheld,
      withheld: true,
    },
  ];
}
