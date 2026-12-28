import { assertEquals, assertStringIncludes } from "@std/assert";
import {
  checkMediaTools,
  MEDIA_WORKER_TOKEN,
  mediaToolsMessage,
  mediaWorkerArgs,
} from "./media-worker.ts";

Deno.test("checkMediaTools names the tools that can't run", async () => {
  const problems = await checkMediaTools((tool) =>
    Promise.resolve(
      tool === "ffmpeg" ? "broken" : tool === "vipsheader" ? "missing" : null,
    )
  );
  assertEquals([...problems], [["ffmpeg", "broken"], [
    "vipsheader",
    "missing",
  ]]);
  assertEquals((await checkMediaTools(() => Promise.resolve(null))).size, 0);
});

Deno.test("mediaToolsMessage says what is wrong and how to fix it", () => {
  const message = mediaToolsMessage(
    new Map([["ffmpeg", "broken"], ["vipsthumbnail", "missing"]]),
  );
  assertStringIncludes(message, "Not installed: vipsthumbnail.");
  assertStringIncludes(message, "Installed but failing to run: ffmpeg.");
  assertStringIncludes(message, "brew install ffmpeg vips");
  assertStringIncludes(message, "apt-get install ffmpeg libvips-tools");
});

Deno.test("the worker may start only the media tools", () => {
  assertStringIncludes(
    mediaWorkerArgs().join(" "),
    "--allow-run=ffmpeg,ffprobe,vipsthumbnail,vipsheader",
  );
  // The worker and the api refuse a shorter token.
  assertEquals(MEDIA_WORKER_TOKEN.length >= 16, true);
});
