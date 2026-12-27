// The files of a prebuilt map for `maps import-fixture` (SRV-21). They come
// from `packages/fixtures/maps/<name>`, checked against the pinned manifest
// hash by the fixtures loader, and go to the server as base64: the server image
// does not carry the fixtures.
import type { ImportFixtureRequest } from "@jetlag/api";
import { REAL_MAP_PINS, type RealMapName } from "@jetlag/fixtures";
import { fsReader, loadRealMapFromDisk } from "@jetlag/fixtures/node";

/** The fixtures this CLI can import. */
export const FIXTURES = Object.keys(REAL_MAP_PINS) as RealMapName[];

export const isFixture = (name: string): name is RealMapName =>
  (FIXTURES as string[]).includes(name);

/** Standard base64 of some bytes, in chunks that `btoa` takes. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The manifest and every present file of a fixture, ready to send. */
export async function loadFixtureFiles(
  name: RealMapName,
): Promise<Pick<ImportFixtureRequest, "manifest" | "files">> {
  const map = await loadRealMapFromDisk(name);
  const manifest = await fsReader(name)(`${REAL_MAP_PINS[name]}.manifest.json`);
  const files: { path: string; data: string }[] = [];
  for (const file of map.manifest.files) {
    if (file.status !== "present") continue;
    files.push({
      path: file.path,
      data: bytesToBase64(map.files.get(file.path)!),
    });
  }
  return { manifest: bytesToBase64(manifest), files };
}
