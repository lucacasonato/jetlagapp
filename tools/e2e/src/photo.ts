// A sample photo for the specs that send pictures: a street at dusk, drawn on
// a canvas in the browser and returned as JPEG bytes. It is made, not stored,
// so the repository holds no image, and it has enough in it (sky, buildings,
// lit windows, a road) to look like a photo in the pictures for the review.
import type { Page } from "@playwright/test";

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
