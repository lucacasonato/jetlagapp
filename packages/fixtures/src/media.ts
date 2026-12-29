// Abstract pictures for the media stories, as data addresses: shapes drawn in
// SVG, so no story fetches anything and no real photo is in the repo.

function picture(background: string, shape: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800">` +
    `<rect width="1200" height="800" fill="${background}"/>${shape}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Like `picture`, with a size of its own, for code that reads the pixels. */
function sized(background: string, shape: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">` +
    `<rect width="1200" height="800" fill="${background}"/>${shape}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * A street corner drawn to read like a photo: soft daylight, grain and
 * texture from SVG noise, facades with windows, a tree, a station sign and a
 * street sign with real lettering, so the redactor's pixelation can be judged
 * on text the size a phone camera catches.
 */
const CORNER = [
  `<defs>`,
  `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6f9fc8"/><stop offset="1" stop-color="#d8e4ea"/></linearGradient>`,
  `<linearGradient id="road" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b5f66"/><stop offset="1" stop-color="#2c2f35"/></linearGradient>`,
  `<linearGradient id="shade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity="0.18"/><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.12"/></linearGradient>`,
  `<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0 0.5 0 0 0 0.22 0"/><feComposite in2="SourceGraphic" operator="in"/><feBlend in="SourceGraphic" mode="multiply"/></filter>`,
  `<filter id="leaves"><feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="3" seed="9"/><feDisplacementMap in="SourceGraphic" scale="40"/></filter>`,
  `</defs>`,
  `<rect width="1200" height="800" fill="url(#sky)"/>`,
  `<g filter="url(#grain)">`,
  // Facades.
  `<rect x="40" y="150" width="440" height="430" fill="#c9b190"/>`,
  `<rect x="680" y="90" width="480" height="490" fill="#a99377"/>`,
  `<rect x="470" y="240" width="220" height="340" fill="#8c8379"/>`,
  ...Array.from({ length: 4 }, (_, r) =>
    Array.from(
      { length: 5 },
      (_, c) =>
        `<rect x="${70 + c * 82}" y="${
          180 + r * 95
        }" width="48" height="62" fill="${
          (r + c) % 3 === 0 ? "#f2d79a" : "#3d4a57"
        }" stroke="#e9ddc8" stroke-width="5"/>`,
    ).join("")),
  ...Array.from({ length: 3 }, (_, r) =>
    Array.from(
      { length: 5 },
      (_, c) =>
        `<rect x="${710 + c * 88}" y="${
          300 + r * 90
        }" width="52" height="58" fill="${
          (r * 2 + c) % 4 === 0 ? "#efd8a3" : "#344251"
        }"/>`,
    ).join("")),
  `<rect x="40" y="150" width="440" height="430" fill="url(#shade)"/>`,
  // Road, kerb and markings.
  `<rect x="0" y="560" width="1200" height="240" fill="url(#road)"/>`,
  `<rect x="0" y="560" width="1200" height="14" fill="#9a9a94"/>`,
  `<path d="M0 700 L1200 680" stroke="#e8e6dc" stroke-width="8" stroke-dasharray="60 40"/>`,
  // Station sign on the right building.
  `<rect x="720" y="160" width="400" height="96" rx="12" fill="#1f4e8c"/>`,
  `<circle cx="772" cy="208" r="30" fill="#fff"/><text x="772" y="222" font-family="Arial, Helvetica, sans-serif" font-size="40" font-weight="700" fill="#1f4e8c" text-anchor="middle">S</text>`,
  `<text x="950" y="225" font-family="Arial, Helvetica, sans-serif" font-size="52" font-weight="700" fill="#fff" text-anchor="middle">CENTRAL</text>`,
  // Street sign on a pole.
  `<rect x="571" y="300" width="10" height="270" fill="#4a4a4a"/>`,
  `<rect x="470" y="300" width="214" height="52" rx="5" fill="#2e7d4f" stroke="#fff" stroke-width="3"/>`,
  `<text x="577" y="337" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="700" fill="#fff" text-anchor="middle">MAIN ST</text>`,
  // A tree.
  `<rect x="300" y="380" width="22" height="190" fill="#5b4330"/>`,
  `<g filter="url(#leaves)"><circle cx="312" cy="360" r="78" fill="#4f7d3c"/><circle cx="270" cy="395" r="50" fill="#5f8f4e"/><circle cx="355" cy="390" r="55" fill="#44703a"/></g>`,
  `</g>`,
].join("");

/**
 * Real photographs for the media viewer's stories, where the zoom's quality
 * and the legibility of text are what is being looked at. They are served
 * by the gallery from `/photos` (`packages/fixtures/photos`, a Storybook
 * static directory), so code that runs outside it does not get them. Metadata
 * is stripped, and none shows a person. From Unsplash (its licence, no
 * attribution needed) through picsum.photos: `plate` is
 * unsplash.com/photos/-XA-fTYYfV0 (landscape, lettering and a plate to read),
 * `street` SyBYM8R6VU4 (portrait), `bridge` IoCWq07GaG4 (landscape, night).
 */
export interface FixturePhotos {
  /** Landscape, 1600 x 898. */
  readonly plate: string;
  /** Portrait, 1200 x 1600. */
  readonly street: string;
  /** Landscape, 1280 x 831. */
  readonly bridge: string;
}

export function fixturePhotos(): FixturePhotos {
  return {
    plate: "/photos/plate.jpg",
    street: "/photos/street.jpg",
    bridge: "/photos/bridge.jpg",
  };
}

export interface FixturePictures {
  readonly platform: string;
  readonly tram: string;
  /** A street corner with a station sign and a street sign: things to hide. */
  readonly corner: string;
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
    corner: sized("#9cc3d5", CORNER),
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
