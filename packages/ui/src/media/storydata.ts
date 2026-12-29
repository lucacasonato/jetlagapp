// Pictures for the media stories: real photographs, a landscape and a portrait
// one, served by the gallery (`fixturePhotos`), so zoom quality and the
// legibility of lettering can be judged.

import { fixturePhotos } from "@jetlag/fixtures";
import { flowMessages } from "@jetlag/fixtures/messages";
import type { MediaItem } from "./media.ts";

/** Two pictures, a clip that cannot play (no network in stories) and one withheld. */
export function storyMedia(): MediaItem[] {
  const { plate, street } = fixturePhotos();
  return [
    {
      id: "plate",
      kind: "image",
      src: plate,
      alt: flowMessages.media.altPlate,
      caption: flowMessages.media.captionPlate,
    },
    {
      id: "street",
      kind: "image",
      src: street,
      alt: flowMessages.media.altStreet,
      caption: flowMessages.media.captionStreet,
    },
    {
      id: "clip",
      kind: "video",
      src: "data:video/webm;base64,",
      poster: street,
      alt: flowMessages.media.altClip,
    },
    {
      id: "hidden",
      kind: "image",
      // Never drawn: the viewer does not render a withheld item.
      src: plate,
      alt: flowMessages.media.altWithheld,
      caption: flowMessages.media.captionWithheld,
      withheld: true,
    },
  ];
}

/** `count` pictures, cycling through the three photographs, for a set long enough to need shrinking dots. */
export function storyMediaMany(count: number): MediaItem[] {
  const { plate, street, bridge } = fixturePhotos();
  const photos = [
    { src: plate, alt: flowMessages.media.altPlate },
    { src: street, alt: flowMessages.media.altStreet },
    { src: bridge, alt: flowMessages.media.altBridge },
  ];
  return Array.from({ length: count }, (_, i): MediaItem => ({
    id: `many-${i + 1}`,
    kind: "image",
    ...photos[i % photos.length]!,
  }));
}
