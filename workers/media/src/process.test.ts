import {
  assert,
  assertEquals,
  assertGreater,
  assertLess,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import {
  assertCleanAvif,
  assertCleanJpeg,
  assertCleanMp4,
  UncleanOutput,
} from "./clean.ts";
import {
  addJpegMetadata,
  concat,
  containsText,
  FIXTURE_LAT,
  FIXTURE_LON,
  makePng,
  SECRETS,
} from "./fixtures.ts";
import { processMedia, Rejection, waveformPeaks } from "./process.ts";
import {
  exec,
  ffmpegMake,
  ffprobeJson,
  imageFields,
  tools,
  toolTest,
  withTempDir,
} from "./testing.ts";

/** What ffprobe reports as format tags is the `ftyp` box: no private data. */
function assertOnlyFileType(tags: Record<string, string> = {}): void {
  assertEquals(
    Object.keys(tags).filter((k) =>
      !["major_brand", "minor_version", "compatible_brands"].includes(k)
    ),
    [],
  );
}

const LOCATION = "+52.5200+013.4050/";

/** A 640x480 JPEG with GPS in its EXIF, XMP and IPTC, rotated by EXIF. */
async function gpsJpeg(dir: string): Promise<string> {
  const png = `${dir}/base.png`;
  await Deno.writeFile(png, makePng(640, 480));
  await ffmpegMake(`${dir}/base.jpg`, ["-i", png, "-q:v", "3"]);
  const withMetadata = addJpegMetadata(
    await Deno.readFile(`${dir}/base.jpg`),
    { orientation: 6 },
  );
  const path = `${dir}/gps.jpg`;
  await Deno.writeFile(path, withMetadata);
  return path;
}

function assertNoSecrets(bytes: Uint8Array, name: string): void {
  for (const secret of SECRETS) {
    assert(!containsText(bytes, secret), `${name} still holds "${secret}"`);
  }
  for (const coordinate of ["52.52", "13.40", "52,31", "13,24"]) {
    assert(!containsText(bytes, coordinate), `${name} holds ${coordinate}`);
  }
}

toolTest("the GPS fixture really has GPS in it", async () => {
  await withTempDir(async (dir) => {
    const path = await gpsJpeg(dir);
    // libvips reads the fixture's EXIF as a photo app would.
    const fields = await imageFields(path);
    assertStringIncludes(fields, "exif-ifd3-GPSLatitude");
    assertStringIncludes(fields, "exif-ifd3-GPSLongitude");
    assertStringIncludes(fields, "52/1 31/1");
    assertStringIncludes(fields, "13/1 24/1");
    assertStringIncludes(fields, "FixtureCam");
    assertStringIncludes(fields, "xmp-data");
    assertStringIncludes(fields, "iptc-data");
    // And the check refuses it.
    assertThrows(
      () => assertCleanJpeg(Deno.readFileSync(path)),
      UncleanOutput,
      "APP1",
    );
    assertEquals(FIXTURE_LAT, 52.52);
    assertEquals(FIXTURE_LON, 13.405);
  });
});

toolTest(
  "photo: GPS, XMP, IPTC and maker notes are gone from every file",
  async () => {
    await withTempDir(async (dir) => {
      const input = await gpsJpeg(dir);
      const out = await Deno.makeTempDir({ dir, prefix: "out-" });
      const result = await processMedia(tools, "image", input, out);

      assertEquals(
        result.files.map((f) => f.file).sort(),
        [
          "1024.avif",
          "1024.jpg",
          "2048.avif",
          "2048.jpg",
          "320.avif",
          "320.jpg",
        ],
      );
      assertEquals(result.mime, "image/jpeg");
      for (const file of result.files) {
        assertNoSecrets(file.bytes, file.file);
        const path = `${out}/${file.file}`;
        // Read back by libvips, which sees every field that a photo app would.
        const fields = await imageFields(path);
        for (
          const banned of ["exif", "gps", "xmp", "iptc", "icc", "orientation"]
        ) {
          assert(
            !fields.toLowerCase().includes(banned),
            `${file.file} has a ${banned} field:\n${fields}`,
          );
        }
        if (file.file.endsWith(".jpg")) assertCleanJpeg(file.bytes);
        else assertCleanAvif(file.bytes);
      }

      // The EXIF rotation was applied to the pixels: 640x480 becomes 480x640.
      assertEquals([result.width, result.height], [480, 640]);
      const thumb = await tools.imageHeader(`${out}/320.jpg`);
      assertEquals(thumb, { width: 240, height: 320 });
      // Small pictures are not enlarged.
      const big = await tools.imageHeader(`${out}/2048.avif`);
      assertEquals(big, { width: 480, height: 640 });
    });
  },
);

toolTest("photo: a PNG and an AVIF are processed, too", async () => {
  await withTempDir(async (dir) => {
    const png = `${dir}/in.png`;
    await Deno.writeFile(png, makePng(3000, 2000));
    const out = await Deno.makeTempDir({ dir });
    const result = await processMedia(tools, "image", png, out);
    assertEquals([result.width, result.height], [2048, 1365]);

    const avif = `${dir}/in.avif`;
    await tools.scaleImage(png, avif, 1024);
    const again = await processMedia(
      tools,
      "image",
      avif,
      await Deno.makeTempDir({ dir }),
    );
    assertEquals([again.width, again.height], [1024, 683]);
  });
});

toolTest("photo: a damaged file is rejected, not crashed on", async () => {
  await withTempDir(async (dir) => {
    const path = `${dir}/bad.jpg`;
    await Deno.writeFile(
      path,
      concat([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), new Uint8Array(100)]),
    );
    const error = await assertRejects(
      () => processMedia(tools, "image", path, dir),
      Rejection,
    );
    assertEquals(error.reason, "unreadable");
  });
});

Deno.test("clean: refuses what a JPEG must not hold", () => {
  const plain = new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xdb,
    0,
    3,
    0,
    0xff,
    0xda,
    0,
    2,
    0x12,
    0xff,
    0x00,
    0xff,
    0xd9,
  ]);
  assertCleanJpeg(plain);
  const withMarker = (marker: number) =>
    concat([
      plain.subarray(0, 2),
      new Uint8Array([0xff, marker, 0, 4, 0x41, 0x42]),
      plain.subarray(2),
    ]);
  for (
    const [marker, name] of [[0xe1, "APP1"], [0xe2, "APP2"], [0xed, "APP13"], [
      0xee,
      "APP14",
    ], [0xfe, "COM"]] as const
  ) {
    assertThrows(
      () => assertCleanJpeg(withMarker(marker)),
      UncleanOutput,
      name,
    );
  }
  assertThrows(
    () => assertCleanJpeg(concat([plain, new Uint8Array([1, 2, 3])])),
    UncleanOutput,
    "trailing",
  );
  assertThrows(
    () => assertCleanJpeg(plain.subarray(0, 10)),
    UncleanOutput,
  );
});

async function makeVideo(
  dir: string,
  options: { size: string; container: "mp4" | "mov"; seconds?: number },
): Promise<string> {
  const path = `${dir}/in.${options.container}`;
  await ffmpegMake(path, [
    "-f",
    "lavfi",
    "-i",
    `testsrc=duration=${options.seconds ?? 1}:size=${options.size}:rate=5`,
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=440:duration=${options.seconds ?? 1}`,
    "-metadata",
    `location=${LOCATION}`,
    "-metadata",
    `location-eng=${LOCATION}`,
    "-metadata",
    `com.apple.quicktime.location.ISO6709=${LOCATION}`,
    "-metadata",
    "com.apple.quicktime.make=FixtureCam",
    "-metadata",
    "title=secret title",
    "-metadata",
    "creation_time=2026-12-23T10:11:12Z",
    "-metadata:s:v",
    "handler_name=FixtureCam video",
    "-movflags",
    "use_metadata_tags",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-c:a",
    "aac",
    "-shortest",
    "-f",
    options.container,
  ]);
  return path;
}

toolTest("video: location atoms and creation time are gone", async () => {
  await withTempDir(async (dir) => {
    for (const container of ["mp4", "mov"] as const) {
      const sub = await Deno.makeTempDir({ dir });
      // Portrait 1440x2560: too big, so it is scaled to 1080x1920.
      const input = await makeVideo(sub, { size: "1440x2560", container });
      const source = await Deno.readFile(input);
      // The fixture holds the location, and the check can see it.
      assert(containsText(source, "52.5200"), "fixture has no location");
      assertThrows(() => assertCleanMp4(source), UncleanOutput);

      const out = await Deno.makeTempDir({ dir: sub });
      const result = await processMedia(tools, "video", input, out);
      assertEquals(result.mime, "video/mp4");
      assertEquals([result.width, result.height], [1080, 1920]);
      const length = result.duration!.total("seconds");
      assert(length > 0.9 && length < 1.2, `duration ${length}`);
      assertEquals(
        result.files.map((f) => f.file).sort(),
        ["1024.jpg", "320.jpg", "video.mp4"],
      );
      assertEquals(result.names, {
        main: "video.mp4",
        poster: "1024.jpg",
        thumb: "320.jpg",
      });

      const mp4 = result.files.find((f) => f.file === "video.mp4")!;
      // Our own parser of the boxes, and the bytes.
      assertCleanMp4(mp4.bytes);
      // x264 writes its settings into the stream; they are cut out, too.
      for (
        const text of [
          ...SECRETS,
          "52.5200",
          "ISO6709",
          "quicktime",
          "x264 - core",
        ]
      ) {
        assert(!containsText(mp4.bytes, text), `video holds "${text}"`);
      }
      // And ffprobe, which is independent of both.
      const probe = await ffprobeJson(`${out}/video.mp4`);
      assertOnlyFileType(probe.format.tags);
      const kinds = probe.streams.map((s) => s.codec_type).sort();
      assertEquals(kinds, ["audio", "video"]);
      for (const stream of probe.streams) {
        const tags = Object.keys(stream.tags ?? {}).sort();
        assert(
          tags.every((t) =>
            ["handler_name", "language", "encoder", "vendor_id"].includes(t)
          ),
          `unexpected stream tags ${tags}`,
        );
        assert(
          !JSON.stringify(stream.tags).includes("Fixture"),
          "the handler name of the source survived",
        );
        assert(!("creation_time" in (stream.tags ?? {})));
      }
      assertEquals(
        probe.streams.find((s) => s.codec_type === "video")?.codec_name,
        "h264",
      );
      assertEquals(
        probe.streams.find((s) => s.codec_type === "audio")?.codec_name,
        "aac",
      );

      for (const file of result.files.filter((f) => f.file.endsWith(".jpg"))) {
        assertCleanJpeg(file.bytes);
      }
      const poster = await tools.imageHeader(`${out}/1024.jpg`);
      assertEquals(poster, { width: 576, height: 1024 });
    }
  });
});

toolTest(
  "video: large landscape is scaled to 1080p, short ones stay",
  async () => {
    await withTempDir(async (dir) => {
      const big = await makeVideo(dir, { size: "2560x1440", container: "mp4" });
      const result = await processMedia(
        tools,
        "video",
        big,
        await Deno.makeTempDir({ dir }),
      );
      assertEquals([result.width, result.height], [1920, 1080]);
      const small = await Deno.makeTempDir({ dir });
      await Deno.remove(big);
      const path = await makeVideo(small, {
        size: "320x240",
        container: "mp4",
      });
      const kept = await processMedia(
        tools,
        "video",
        path,
        await Deno.makeTempDir({ dir }),
      );
      assertEquals([kept.width, kept.height], [320, 240]);
    });
  },
);

toolTest("video: a file without a picture is rejected", async () => {
  await withTempDir(async (dir) => {
    const path = `${dir}/sound.mp4`;
    await ffmpegMake(path, [
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      "-c:a",
      "aac",
    ]);
    const error = await assertRejects(
      () => processMedia(tools, "video", path, dir),
      Rejection,
    );
    assertEquals(error.reason, "no_stream");
  });
});

/** A WebM voice recording, as a browser makes it, with tags. */
async function makeVoice(dir: string, seconds = 3): Promise<string> {
  const path = `${dir}/voice.webm`;
  await ffmpegMake(path, [
    "-f",
    "lavfi",
    // Silence for half of the time, then a tone.
    "-i",
    `aevalsrc=if(lt(t\\,${
      seconds / 2
    })\\,0\\,0.5*sin(2*PI*440*t)):s=48000:d=${seconds}`,
    "-metadata",
    `location=${LOCATION}`,
    "-metadata",
    "title=secret title",
    "-metadata",
    "artist=FixtureCam",
    "-metadata",
    "creation_time=2026-12-23T10:11:12Z",
    "-c:a",
    "libopus",
  ]);
  return path;
}

toolTest(
  "voice: AAC mono M4A, normalised, with a waveform and no tags",
  async () => {
    await withTempDir(async (dir) => {
      const input = await makeVoice(dir);
      const out = await Deno.makeTempDir({ dir });
      const result = await processMedia(tools, "audio", input, out);
      assertEquals(result.mime, "audio/mp4");
      assertEquals(result.names, {
        main: "voice.m4a",
        waveform: "waveform.json",
      });
      assertEquals(result.width, null);
      const seconds = result.duration!.total("seconds");
      assert(seconds > 2.9 && seconds < 3.2, `duration ${seconds}`);

      const probe = await ffprobeJson(`${out}/voice.m4a`);
      const audio = probe.streams[0]!;
      assertEquals(probe.streams.length, 1);
      assertEquals(audio.codec_name, "aac");
      assertEquals(audio.profile, "LC");
      assertEquals(audio.channels, 1);
      assertEquals(audio.sample_rate, "48000");
      const bitRate = Number(audio.bit_rate);
      // 48 kbit/s at most. The silent half costs almost nothing.
      assert(bitRate > 10000 && bitRate < 60000, `bit rate ${bitRate}`);
      assertOnlyFileType(probe.format.tags);

      const m4a = result.files.find((f) => f.file === "voice.m4a")!;
      assertCleanMp4(m4a.bytes);
      for (const text of [...SECRETS, "52.5200", "FixtureCam", "2026-12-23"]) {
        assert(!containsText(m4a.bytes, text), `voice holds "${text}"`);
      }

      const waveform = JSON.parse(
        new TextDecoder().decode(
          result.files.find((f) => f.file === "waveform.json")!.bytes,
        ),
      );
      const peaks: number[] = waveform.peaks;
      assertEquals(peaks.length, 100);
      assert(peaks.every((p) => Number.isInteger(p) && p >= 0 && p <= 255));
      assertEquals(Math.max(...peaks), 255);
      // Quiet first half, loud second half.
      assertLess(Math.max(...peaks.slice(0, 40)), 25);
      assertGreater(Math.min(...peaks.slice(60, 95)), 150);
    });
  },
);

toolTest("voice: the other formats browsers record are accepted", async () => {
  await withTempDir(async (dir) => {
    const cases: [string, string[]][] = [
      ["a.m4a", ["-c:a", "aac"]],
      ["a.ogg", ["-c:a", "libopus"]],
      ["a.mp3", ["-c:a", "libmp3lame"]],
      ["a.aac", ["-c:a", "aac", "-f", "adts"]],
    ];
    for (const [name, codec] of cases) {
      const path = `${dir}/${name}`;
      await ffmpegMake(path, [
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=300:duration=1",
        ...codec,
      ]);
      const result = await processMedia(
        tools,
        "audio",
        path,
        await Deno.makeTempDir({ dir }),
      );
      assertEquals(result.mime, "audio/mp4", name);
    }
  });
});

toolTest("voice: more than five minutes is rejected", async () => {
  await withTempDir(async (dir) => {
    const path = `${dir}/long.m4a`;
    await ffmpegMake(path, [
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=300:duration=305:sample_rate=8000",
      "-c:a",
      "aac",
      "-b:a",
      "16k",
    ]);
    const error = await assertRejects(
      () => processMedia(tools, "audio", path, dir),
      Rejection,
    );
    assertEquals(error.reason, "too_long");
  });
});

toolTest("voice: a file without sound is rejected", async () => {
  await withTempDir(async (dir) => {
    const path = `${dir}/silent.mp4`;
    await ffmpegMake(path, [
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=1:size=160x120:rate=5",
      "-c:v",
      "libx264",
    ]);
    const error = await assertRejects(
      () => processMedia(tools, "audio", path, dir),
      Rejection,
    );
    assertEquals(error.reason, "no_stream");
  });
});

Deno.test("waveform: peaks are relative to the loudest one", () => {
  const samples = new Int16Array(1000);
  samples[10] = 1000;
  samples[500] = -2000;
  samples[999] = 500;
  const peaks = waveformPeaks(samples, 10);
  assertEquals(peaks.length, 10);
  assertEquals(peaks[5], 255);
  assertEquals(peaks[0], 128);
  assertEquals(peaks[9], 64);
  assertEquals(peaks[3], 0);
  assertEquals(waveformPeaks(new Int16Array(50), 100), new Array(100).fill(0));
  assertEquals(waveformPeaks(new Int16Array(0), 100).length, 100);
  // Keep the shell helper imported for the other tests in this file.
  assertEquals(typeof exec, "function");
});
