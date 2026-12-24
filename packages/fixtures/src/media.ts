// Abstract pictures for the media stories, as data addresses: shapes drawn in
// SVG, so no story fetches anything and no real photo is in the repo.

function picture(background: string, shape: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800">` +
    `<rect width="1200" height="800" fill="${background}"/>${shape}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export interface FixturePictures {
  readonly platform: string;
  readonly tram: string;
}

export function fixturePictures(): FixturePictures {
  return {
    platform: picture(
      "#2f5d62",
      `<rect x="150" y="420" width="900" height="60" fill="#d9c8a9"/>` +
        `<circle cx="820" cy="250" r="110" fill="#f2b84b"/>` +
        `<rect x="260" y="180" width="40" height="240" fill="#d9c8a9"/>`,
    ),
    tram: picture(
      "#7a5c8e",
      `<rect x="300" y="300" width="600" height="220" rx="40" fill="#f4eee6"/>` +
        `<circle cx="420" cy="540" r="40" fill="#241f2b"/>` +
        `<circle cx="780" cy="540" r="40" fill="#241f2b"/>`,
    ),
  };
}

/** A picture of a chat message: the address and the size it was taken at. */
export interface FixtureThumb {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

const THUMBS: readonly [string, string][] = [
  [
    "#2f5d62",
    `<circle cx="820" cy="250" r="110" fill="#f2b84b"/><rect x="150" y="420" width="900" height="60" fill="#d9c8a9"/>`,
  ],
  [
    "#7a5c8e",
    `<rect x="300" y="300" width="600" height="220" rx="40" fill="#f4eee6"/><circle cx="420" cy="540" r="40" fill="#241f2b"/>`,
  ],
  [
    "#8e5c3a",
    `<rect x="200" y="200" width="800" height="400" rx="60" fill="#e8d6b8"/>`,
  ],
  [
    "#3a5c8e",
    `<circle cx="600" cy="400" r="260" fill="#b9d2f2"/>`,
  ],
  [
    "#5c8e3a",
    `<rect x="100" y="500" width="1000" height="100" fill="#d2f2b9"/>`,
  ],
];

/** `count` abstract pictures for chat media stories, repeating after five. */
export function fixtureThumbs(count: number): FixtureThumb[] {
  return Array.from({ length: count }, (_, i) => {
    const [background, shape] = THUMBS[i % THUMBS.length]!;
    return { src: picture(background, shape), width: 1200, height: 800 };
  });
}

/** A plain map grid for a location pin story. No real place. */
export function fixtureStaticMap(): string {
  const rows = Array.from(
    { length: 8 },
    (_, i) =>
      `<path d="M0 ${i * 100} H1200" stroke="#c9d6c5" stroke-width="6"/>`,
  );
  const columns = Array.from(
    { length: 12 },
    (_, i) =>
      `<path d="M${i * 100} 0 V800" stroke="#c9d6c5" stroke-width="6"/>`,
  );
  return picture("#e6eddc", [...rows, ...columns].join(""));
}
