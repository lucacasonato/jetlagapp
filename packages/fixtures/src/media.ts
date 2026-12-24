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
