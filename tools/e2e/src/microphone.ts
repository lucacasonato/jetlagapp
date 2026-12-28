// A microphone for the voice messages of the feed (03 §6.2). A browser on a
// build machine has no audio input and may never answer `getUserMedia`, so a
// page that records gets a tone from the Web Audio API instead. The page's own
// `MediaRecorder` still encodes it, so the rest of the path is the real one.
import type { BrowserContext } from "@playwright/test";

const SCRIPT = () => {
  // On the prototype, not on `navigator.mediaDevices`: in WebKit a property
  // set on that object did not hold once the game page was the context's first
  // load of the app (sign-in no longer loads /welcome first), so the page got
  // the real `getUserMedia` and its refusal.
  const proto = (globalThis as { MediaDevices?: { prototype: MediaDevices } })
    .MediaDevices?.prototype;
  if (proto === undefined) return;
  Object.defineProperty(proto, "getUserMedia", {
    configurable: true,
    writable: true,
    value: () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const out = context.createMediaStreamDestination();
      tone.frequency.value = 440;
      tone.connect(out);
      tone.start();
      return Promise.resolve(out.stream);
    },
  });
};

/** Every page of the context records a tone, with no prompt and no device. */
export async function fakeMicrophone(context: BrowserContext): Promise<void> {
  await context.addInitScript(SCRIPT);
}
