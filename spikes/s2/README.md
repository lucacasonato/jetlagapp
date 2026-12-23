# SPK-S2: offline packs in the shell

Throwaway spike for 05 §1.6 (S2) and §4.6.6. A 500 MB map pack is downloaded in
resumable chunks, verified, and read by MapLibre GL JS through a native scheme
handler with Range support (shells) or from OPFS (web). Nothing under `apps/` or
`packages/` changes: the shells are copied to a scratch directory.

| File                                                                                | Role                                                                                        |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `build-pack.ts`                                                                     | Builds the pack as the object store holds it, with a MAP-07 `PackManifest` and chunk hashes |
| `server.ts`                                                                         | Static server with Range (stands in for the presigned bucket), `--rate`, `--corrupt`        |
| `web/`                                                                              | Test page: OPFS backend (`opfs.js`), the benchmark, the Range probe (`spike.js`)            |
| `ios/PackSpike.swift`                                                               | Plugin `PackSpike` (download, status, remove), `PackSchemeHandler`, view controller         |
| `android/PackSpikePlugin.java`                                                      | Same plugin for Android                                                                     |
| `android/PackWebViewClient.java`                                                    | `shouldInterceptRequest` handler for `/_packs/` with Range                                  |
| `desktop.mjs`                                                                       | Runs the page in desktop Chrome or WebKit (Playwright) with a persistent profile            |
| `make-www.sh`, `setup-app.sh`, `refresh-www.sh`, `build-ios.sh`, `build-android.sh` | Scratch app build                                                                           |

## The pack

A real Protomaps basemap extract of Switzerland, not synthetic: build `20261220`
of build.protomaps.com, bbox `5.95,45.8,10.5,47.8`, maxzoom 14, 502 498 702
bytes (37 326 tiles). Made with the `pmtiles` binary of the map pipeline image:

```sh
docker run --rm -v /tmp/s2/pack:/out --entrypoint pmtiles jetlag-map-pipeline:dev \
  extract https://build.protomaps.com/20261220.pmtiles /out/basemap.pmtiles \
  --bbox=5.95,45.8,10.5,47.8 --maxzoom=14
```

`build-pack.ts` wraps it with stand-ins: a 99-byte map manifest, a 2-byte bundle
and a 20 MiB seeded-noise file in place of a FlatGeobuf layer (three chunks).
Total 523 470 323 bytes. Style assets (Noto Sans glyph ranges 0-511, light
sprites) come from protomaps/basemaps-assets; libraries are maplibre-gl 6.23.1,
pmtiles 4.5.0, @protomaps/basemaps 5.7.2, installed outside the repo.

## Run

```sh
export S2_DIR=/tmp/s2                       # libs/ and assets/ live here (see make-www.sh)
deno run -A spikes/s2/build-pack.ts $S2_DIR/pack/basemap.pmtiles $S2_DIR/serve
sh spikes/s2/make-www.sh
deno run -A spikes/s2/server.ts --pack $S2_DIR/serve --web $S2_DIR/www [--rate 20] [--corrupt 251658240] &
node spikes/s2/desktop.mjs                  # desktop; --query "remove=1&stopAfterChunks=20"
sh spikes/s2/setup-app.sh                   # scratch Capacitor app from the NAT-01 shells
sh spikes/s2/build-ios.sh <simulator-udid>  # Swift 5 mode, unsigned
adb reverse tcp:8099 tcp:8099 && sh spikes/s2/build-android.sh <serial>
```

The app downloads the pack on start if it is missing, then runs the benchmark
and logs `[s2] RESULT {...}` (server log, console, logcat). Kill the app during
the download and start it again to test resume.

## Wiring into the shells (what NAT-07b has to do)

- **iOS.** Capacitor registers one `WKURLSchemeHandler` for `capacitor` and
  WebKit allows one per scheme. `PackViewController` overrides
  `webViewConfiguration(for:)` and swaps the class of the configuration to
  `PackConfiguration`, whose `setURLSchemeHandler` wraps Capacitor's handler in
  `PackSchemeHandler` (forwards everything except `/_packs/`). This relies on
  the isa swap; the alternatives are a second scheme with CORS headers or the
  stock handler (below).
- **Android.** `MainActivity` calls
  `getBridge().setWebViewClient(new
  PackWebViewClient(bridge))` after
  `super.onCreate`, and registers the plugin before it.
- Test-only edits in the scratch app: ATS `NSAllowsLocalNetworking`, debug
  `network_security_config` cleartext for `localhost`, `allowMixedContent`.

## Findings that change the design

1. **Android WebView applies the request's Range start to the stream itself.**
   It skips `start` bytes of whatever `WebResourceResponse` stream it gets and
   sizes Content-Length from `available()`. A stream that begins at `start`
   (what the spec of `shouldInterceptRequest` suggests) is skipped twice and the
   fetch fails (`Failed to fetch`), except for ranges that start at 0. The
   stream must begin at byte 0 and end after the last byte of the range, with
   `skip()` implemented as a seek and `available()` as the bytes left. Setting
   Content-Length yourself gives a duplicate header (`0, 16`).
2. **Header names keep the page's case on Android** (`range`, as pmtiles sends
   it). A case-sensitive `get("Range")` misses it and the handler serves the
   whole 500 MB file.
3. **Capacitor's stock iOS handler already does Range** if the Router maps
   `/_packs/...` to the files (`PackRouter`,
   `defaults write dev.lcas.jetlagapp
   s2.handler stock`). It is not
   conformant: `-n` suffix returns the first n+1 bytes, a range past EOF returns
   a Content-Range that claims bytes beyond the file, a start past EOF returns
   206 instead of 416, and any request without `Range` reads the whole file into
   memory. GL JS never sends those, and the frame rate was the same. The custom
   handler is correct on all of them and streams.
4. Android 416 responses fail the fetch in WebView (the other probes pass).
   PMTiles never asks for an unsatisfiable range.
5. MapLibre 6 ships `.mjs` files; Capacitor's iOS handler has no MIME type for
   `.mjs` and the worker is refused. Ship them as `.js` and call `setWorkerUrl`.
6. Safari: `FileSystemWritableFileStream.write({type: "write", position})`
   produced empty files in the WebKit build tested; `seek()` then `write()`
   works. `FileSystemFileHandle.move(name)` threw, so the OPFS layout does not
   rename.

## Not covered

Background transfer (`URLSession` background configuration, WorkManager) is
NAT-07b's; this spike downloads in the foreground with one connection.
Whole-file sha256 is computed natively only; the web checks chunks (which cover
every byte) and size.
