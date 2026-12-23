// What the worker accepts (05 §3.4 step 7: "rejects files over limits").
// Sizes in bytes are limited earlier, by the api, when the file is created.

/** Source pixels of a picture. A 48 MP phone photo is well inside. */
export const MAX_IMAGE_PIXELS = 100_000_000;
export const MAX_IMAGE_SIDE = 30_000;

/** Source video: no larger than 8K, so a decode can't use unbounded memory. */
export const MAX_VIDEO_PIXELS = 8192 * 4320;
export const MAX_VIDEO_SIDE = 8192;

export const MAX_VIDEO_SECONDS = 300;
/** Voice messages are at most 5 minutes (05 §3.4). */
export const MAX_AUDIO_SECONDS = 300;

/** The picture sizes of the processed files (05 §3.4). */
export const IMAGE_SIZES = [2048, 1024, 320] as const;
/** Output video fits in 1920x1080, or 1080x1920 when it is upright. */
export const VIDEO_LONG_SIDE = 1920;
export const VIDEO_SHORT_SIDE = 1080;

export const VOICE_BITRATE = "48k";
export const VOICE_SAMPLE_RATE = 48000;
/** Sample rate of the audio the waveform is read from. */
export const WAVEFORM_SAMPLE_RATE = 8000;

/** Longest a tool may run. Past this it is killed and the job is retried. */
export const TOOL_TIMEOUT_SECONDS = {
  image: 60,
  probe: 30,
  video: 600,
  audio: 120,
} as const;
