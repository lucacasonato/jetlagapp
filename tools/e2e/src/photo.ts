// A sample photo for the specs that send pictures: a street at dusk, drawn on
// a canvas in the browser and returned as JPEG bytes. It is made, not stored,
// so the repository holds no image, and it has enough in it (sky, buildings,
// lit windows, a road) to look like a photo in the pictures for the review.
import type { Locator, Page } from "@playwright/test";

export async function samplePhoto(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    const g = canvas.getContext("2d")!;
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const sky = g.createLinearGradient(0, 0, 0, 520);
    sky.addColorStop(0, "#27406b");
    sky.addColorStop(0.55, "#e0866a");
    sky.addColorStop(1, "#f7d6a0");
    g.fillStyle = sky;
    g.fillRect(0, 0, 1200, 800);
    g.fillStyle = "rgba(255, 244, 214, 0.9)";
    g.beginPath();
    g.arc(880, 410, 60, 0, Math.PI * 2);
    g.fill();
    for (let layer = 0; layer < 3; layer++) {
      const shade = [70, 48, 30][layer]!;
      g.fillStyle = `rgb(${shade + 20}, ${shade + 24}, ${shade + 40})`;
      let x = -40;
      while (x < 1240) {
        const w = 90 + random() * 120;
        const h = 150 + random() * (190 + layer * 80);
        g.fillRect(x, 560 - h, w, h + 240);
        if (layer === 2) {
          for (let wy = 560 - h + 20; wy < 540; wy += 34) {
            for (let wx = x + 14; wx < x + w - 20; wx += 28) {
              g.fillStyle = random() > 0.45
                ? "rgba(255, 214, 120, 0.95)"
                : "rgba(20, 26, 40, 0.8)";
              g.fillRect(wx, wy, 14, 20);
            }
          }
          g.fillStyle = `rgb(${shade + 20}, ${shade + 24}, ${shade + 40})`;
        }
        x += w + 6;
      }
    }
    const road = g.createLinearGradient(0, 560, 0, 800);
    road.addColorStop(0, "#3b3f4a");
    road.addColorStop(1, "#1d2028");
    g.fillStyle = road;
    g.fillRect(0, 560, 1200, 240);
    g.fillStyle = "rgba(255, 255, 255, 0.75)";
    for (let i = 0; i < 6; i++) {
      g.beginPath();
      g.moveTo(560 + i * 14, 580 + i * 40);
      g.lineTo(640 - i * 14, 580 + i * 40);
      g.lineTo(650 - i * 26, 600 + i * 40 + 14);
      g.lineTo(550 + i * 26, 600 + i * 40 + 14);
      g.fill();
    }
    // Film grain.
    const image = g.getImageData(0, 0, 1200, 800);
    for (let i = 0; i < image.data.length; i += 4) {
      const n = (random() - 0.5) * 18;
      image.data[i]! += n;
      image.data[i + 1]! += n;
      image.data[i + 2]! += n;
    }
    g.putImageData(image, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.85);
  });
  return Buffer.from(url.split(",")[1]!, "base64");
}

// Pictures and helpers for the redaction specs.

/**
 * A picture with things to hide: sky, a red sign with a name on it, and
 * black and white stripes, 1200 by 800, as PNG.
 */
export async function testPicture(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "rgb(60, 140, 230)";
    g.fillRect(0, 0, 1200, 480);
    g.fillStyle = "rgb(200, 30, 30)";
    g.fillRect(720, 120, 336, 160);
    g.fillStyle = "#fff";
    g.font = "bold 64px sans-serif";
    g.fillText("CENTRAL", 750, 225);
    for (let x = 0; x < 1200; x += 8) {
      g.fillStyle = (x / 8) % 2 === 0 ? "#fff" : "#000";
      g.fillRect(x, 480, 8, 320);
    }
    return canvas.toDataURL("image/png");
  });
  return Buffer.from(url.split(",")[1]!, "base64");
}

/** Drags the mouse through points given as shares of an element's box. */
export async function drag(
  page: Page,
  target: Locator,
  points: readonly (readonly [number, number])[],
): Promise<void> {
  const box = (await target.boundingBox())!;
  const at = ([x, y]: readonly [number, number]) =>
    [box.x + x * box.width, box.y + y * box.height] as const;
  const [first, ...rest] = points;
  await page.mouse.move(...at(first!));
  await page.mouse.down();
  for (const point of rest) await page.mouse.move(...at(point), { steps: 8 });
  await page.mouse.up();
}

/** Decodes a picture in the page and reads the colour at shares of its size. */
export async function pixelsOf(
  page: Page,
  bytes: Buffer,
  points: readonly (readonly [number, number])[],
): Promise<[number, number, number][]> {
  return await page.evaluate(async ({ data, points }) => {
    const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(
      new Blob([raw], { type: "image/jpeg" }),
    );
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const g = canvas.getContext("2d")!;
    g.drawImage(image, 0, 0);
    return points.map(([x, y]) => {
      const p = g.getImageData(
        Math.floor(x * image.width),
        Math.floor(y * image.height),
        1,
        1,
      ).data;
      return [p[0]!, p[1]!, p[2]!] as [number, number, number];
    });
  }, { data: bytes.toString("base64"), points });
}

/**
 * A car at the kerb in daylight, drawn on a canvas, for the specs of the
 * curses that ask for a photo of a car. JPEG bytes, 1200 by 800.
 */
export async function carPhoto(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    const g = canvas.getContext("2d")!;
    const sky = g.createLinearGradient(0, 0, 0, 480);
    sky.addColorStop(0, "#7db4e6");
    sky.addColorStop(1, "#d9ecfb");
    g.fillStyle = sky;
    g.fillRect(0, 0, 1200, 800);
    // A row of houses behind.
    const houses = ["#c9b79c", "#b5a38a", "#d8c9b0", "#bba58b"];
    houses.forEach((color, i) => {
      g.fillStyle = color;
      g.fillRect(i * 300, 220, 300, 280);
      g.fillStyle = "#6b4f3a";
      g.fillRect(i * 300 + 20, 190, 260, 40);
      g.fillStyle = "#e9f2fb";
      for (let w = 0; w < 3; w++) {
        g.fillRect(i * 300 + 40 + w * 80, 270, 50, 70);
      }
    });
    // Pavement and road.
    g.fillStyle = "#b9b9b4";
    g.fillRect(0, 500, 1200, 70);
    g.fillStyle = "#4a4d55";
    g.fillRect(0, 570, 1200, 230);
    g.fillStyle = "rgba(255, 255, 255, 0.8)";
    for (let x = 40; x < 1200; x += 200) g.fillRect(x, 700, 110, 10);
    // The car: a long dark blue saloon.
    g.fillStyle = "rgba(0, 0, 0, 0.28)";
    g.beginPath();
    g.ellipse(600, 650, 380, 34, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#1b2f5c";
    g.beginPath();
    g.moveTo(230, 610);
    g.lineTo(250, 530);
    g.quadraticCurveTo(300, 500, 400, 495);
    g.lineTo(470, 420);
    g.quadraticCurveTo(520, 395, 640, 395);
    g.lineTo(780, 400);
    g.quadraticCurveTo(850, 420, 900, 495);
    g.lineTo(980, 510);
    g.quadraticCurveTo(1010, 560, 985, 610);
    g.closePath();
    g.fill();
    g.fillStyle = "#a9c9e8";
    g.beginPath();
    g.moveTo(490, 495);
    g.lineTo(535, 435);
    g.lineTo(640, 430);
    g.lineTo(640, 495);
    g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(665, 495);
    g.lineTo(665, 430);
    g.lineTo(765, 436);
    g.lineTo(820, 495);
    g.closePath();
    g.fill();
    g.fillStyle = "#e9edf2";
    g.fillRect(228, 560, 16, 24);
    g.fillStyle = "#f5c24a";
    g.fillRect(962, 540, 24, 18);
    for (const x of [400, 820]) {
      g.fillStyle = "#111";
      g.beginPath();
      g.arc(x, 612, 62, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#c5c9d0";
      g.beginPath();
      g.arc(x, 612, 30, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = "#e9edf2";
    g.fillRect(540, 575, 120, 36);
    g.fillStyle = "#1b2f5c";
    g.font = "bold 26px sans-serif";
    g.fillText("AU 2019", 553, 602);
    return canvas.toDataURL("image/jpeg", 0.85);
  });
  return Buffer.from(url.split(",")[1]!, "base64");
}
