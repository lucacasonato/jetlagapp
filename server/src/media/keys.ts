// Bucket keys of a media file (05 §3.4). The raw upload and the client's
// preview sit under `quarantine/`. What the worker makes sits under `media/`,
// in files with fixed names so that a purge can find them without a listing.

/** The raw upload. */
export const originalKey = (id: string): string => `quarantine/${id}/original`;

/** The client's own 320 px preview. */
export const thumbKey = (id: string): string => `quarantine/${id}/thumb`;

/** Every file name the worker can write for one media file. */
export const DERIVED_FILES = [
  // Images: JPEG and AVIF at three sizes.
  "2048.jpg",
  "1024.jpg",
  "320.jpg",
  "2048.avif",
  "1024.avif",
  "320.avif",
  // Video. Its poster is `1024.jpg` and its preview `320.jpg`.
  "video.mp4",
  // The 320 px preview made first, from the client's thumb.
  "preview.jpg",
  // Voice messages.
  "voice.m4a",
  "waveform.json",
  // The worker's answer, so a retry can repeat it without redoing the work.
  "result.json",
] as const;

export type DerivedFile = (typeof DERIVED_FILES)[number];

export const derivedKey = (id: string, file: DerivedFile): string =>
  `media/${id}/${file}`;

/** Every key a purge deletes under `media/`. */
export const allDerivedKeys = (id: string): string[] =>
  DERIVED_FILES.map((file) => derivedKey(id, file));
