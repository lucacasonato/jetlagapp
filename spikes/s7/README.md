# SPK-S7: Temporal and MF2 runtime in WebViews

One deterministic workload (`src/workload.ts`) runs on Deno, in the iOS
WKWebView and in the Android WebView, and each run produces a digest per area:

- `rules`: every fixture game state (`ALL_GAME_STATES`), built by replaying
  intents through the real play machine; events and final state are hashed.
- `temporal`: zone transitions, DST arithmetic and duration rounding in eight
  zones.
- `i18nDataFree`: compiled messages that don't depend on locale data
  (`INTL_DATA_FREE`) over all golden cases.
- `temporalLocale`, `i18nCompiled`, `i18nReference`: everything that goes
  through the engine's `Intl` data (`toLocaleString`, `Intl.DurationFormat`,
  unit and date formats). 1211 golden cases (sample catalog x args x 7 contexts
  in `en`, `de`, `ar`, `ar-XB`), formatted by the compiled functions and by the
  `messageformat` reference runtime.

`portableDigest` covers `rules`, `temporal` and `i18nDataFree`: it must be the
same everywhere. `digest` covers every area. Each run also records whether
compiled output equals reference output in that engine.

Temporal comes from `loadTemporal()` (native when present, polyfill otherwise).
The page runs once with that, then again in a fresh iframe realm with the
polyfill forced.

## Run

```sh
deno run -A spikes/s7/src/deno.ts out/deno-auto.json            # native
deno run -A spikes/s7/src/deno.ts out/deno-poly.json --polyfill # forced
spikes/s7/run-ios.sh <booted-simulator-udid> out
spikes/s7/run-android.sh <adb-serial> out
deno run --allow-read spikes/s7/src/compare.ts out/deno-auto.json out/ios-auto.json ...
```

The scripts build `dist/` with Vite, `cap sync`, overwrite the shell's web
assets (git-ignored), build and install the shell, and read the page's
`console.log` (base64 chunks) from `simctl launch --console-pty` and logcat.
`compare.ts` exits non-zero if `portableDigest` differs or compiled output
differs from the reference.

## Results (2026-12-23)

| Runtime                                     | Engine       | Temporal             | portable   | compiled == reference | all areas vs Deno                                |
| ------------------------------------------- | ------------ | -------------------- | ---------- | --------------------- | ------------------------------------------------ |
| Deno 2.9.5                                  | V8 15.0      | native               | `193ae886` | yes                   | baseline                                         |
| Deno 2.9.5, forced                          | V8 15.0      | polyfill             | `193ae886` | yes                   | identical                                        |
| iOS 26.3 simulator, Capacitor WKWebView     | WebKit 26.3  | polyfill (no native) | `193ae886` | yes                   | 170 of 1211 cases differ, 12 of 18 locale probes |
| same, polyfill forced in a fresh realm      |              | polyfill             | `193ae886` | yes                   | same as above                                    |
| Android 16 emulator, WebView 134.0.6998.135 | Chromium 134 | polyfill (no native) | `193ae886` | yes                   | 24 of 1211 cases differ, 6 of 18 locale probes   |
| same, polyfill forced in a fresh realm      |              | polyfill             | `193ae886` | yes                   | same as above                                    |

Not tested:

- Real iOS 18. Only the iOS 26.3 runtime is installed. It reports
  `iPhone OS
  18_7` in its user agent (frozen), has no native Temporal, so the
  polyfill path is the natural path there, and forcing it changes nothing. The
  JS engine, WebKit and ICU/CLDR of iOS 18.x are older than 26.3 and are not
  covered.
- Native Temporal in a WebView. The emulator's WebView is 134; native needs 144+
  (05 §2.6.7). Native Temporal is only covered on Deno.
- Native Temporal vs polyfill on a phone engine (needs the two above).

## Differences

Everything that differs is `Intl` locale data (CLDR/ICU version), never Temporal
or our code. The rules, Temporal arithmetic and zone transitions, and data-free
messages are identical on all runtimes, and compiled output equals the reference
runtime on every runtime.

Android (Chromium 134) vs Deno (V8 15), 24 cases:

- `test.starts` and `test.starts.default`, locales `ar` and `ar-XB`: Deno
  formats `29/03/2026 4:59 ص`, Android `29/03/2026، 4:59 ص` (comma between date
  and time in the CLDR for `ar` medium date-time).
- The same date-time comma, and Japanese full dates (`2026/10/25日曜日` on Deno,
  `2026年10月25日日曜日` on Android) in the `toLocaleString` probes.

iOS 26.3 (WebKit) vs Deno, 170 cases. Android and iOS differ from each other in
all 170 of these.

- Date-time joiner in `en`: Deno `Mar 29, 2026, 1:59 AM`, iOS
  `Mar 29, 2026 at
  1:59 AM` (`test.starts`, `test.starts.default`). Also the
  `ar` comma after the month in full dates (`29 مارس، 2026`), and Japanese dates
  with a space before the weekday.
- `:jl:duration` in `de`, `ar`: mostly `style=narrow` (`test.deadline`,
  `test.duration.minutes`): Deno `0 Sek.`, `1 Min.`, `0 ms`, iOS `0s`, `1min`,
  `0ms`. `test.duration.short` differs only in `ar` (list joiner). List joiner
  for two items in `de` long style (`test.duration.long`, `test.mixed`): Deno
  `1 Stunde, 5 Minuten`, iOS `1 Stunde und 5 Minuten`. `ar` list:
  `1 س، و5 د، و4 ث` vs `1 س 5 د 4 ث`. See "iOS German data" below: iOS is not
  falling back.
- Negative durations in `ar`: iOS wraps the value in an extra isolate
  (`⁨‎-0:02:30⁩`) that Deno doesn't.
- `:jl:distance` in `ar-XB` for one mile: Deno `ميل` (no number, CLDR singular
  form), iOS `1 ميل` (`test.cost#2`, `test.distance.long#2`,
  `test.distance.value#2`).

`Intl.DurationFormat` and `Intl.Locale.getTextInfo` exist on all three. Time
zone counts from `Intl.supportedValuesOf("timeZone")` differ (Deno 418, iOS 445,
Android 417), but every transition and offset in the probe matched.

## Findings

- The Temporal polyfill gives byte-identical results to native Temporal on Deno,
  and the rules engine hashes identically on every runtime.
- "Identical golden output" cannot hold for strings that go through `Intl` data:
  two WebViews and Deno give three different results for German and Arabic
  durations, date-times and units. `golden.json` from Deno can only be compared
  on `INTL_DATA_FREE` messages, as `golden.test.ts` already does.
- Our compiled functions equal the reference runtime inside each engine, which
  is the property that matters (it holds on all three).

## iOS German data (probe)

`probe/index.html` (run with `probe/run-ios.sh <udid> out.json`) asks each
`Intl` API about `de`, `ar`, `ja`, `fr` in the same Capacitor WKWebView (iOS
26.3 simulator; device language `en-NL`, `navigator.language` `en-GB`, which
only affect the default locale, not explicit ones). Deno 2.9.5 was probed with
the same script.

- iOS has data for all four locales in every API: `supportedLocalesOf` returns
  `de, ar, ja, fr` for `DurationFormat`, `NumberFormat`, `DateTimeFormat` and
  `ListFormat`, and `resolvedOptions().locale` is the requested locale (`de`,
  numberingSystem `latn`) for each style. There is no fallback to root.
- `de` on iOS: `DurationFormat` short is `1 Std., 5 Min. und 4 Sek.` (same as
  Deno), long is `1 Stunde, 5 Minuten und 4 Sekunden` (same), digital is
  `1:05:04`. `NumberFormat` unit minute short is `1 Min.`, long `1 Minute` /
  `5 Minuten`; `DateTimeFormat` medium is `25.10.2026`; `ListFormat` is
  `1, 2 und 3`. All equal to Deno.
- The `0s` / `1min` / `1h 5min 4s` outputs are `style=narrow`, which our
  `:jl:duration` messages use (`test.deadline`, `test.duration.minutes`). The
  CLDR `de` narrow pattern is the compact `1h 5min 4s`, and `NumberFormat`
  narrow gives the same on iOS (`1min`). Deno differs: its `de` narrow equals
  short (`1 Min.`), and its `ja` narrow is the English-like `1h5m4s` / `1m`
  where iOS gives `1時間5分4秒` / `1分`. So the fallback, if any, is on the V8
  side for narrow, not on iOS. `short` and `long` are fine on both.
- It is not a `DurationFormat` bug: `NumberFormat` unit formatting joined with
  `ListFormat` (`type: "unit"`) gives exactly the same strings as
  `DurationFormat` for every style and locale on both engines (probe key
  `composed.*`), because both read the same data. Switching would not change iOS
  output. Where engines differ (narrow style, `ar` list joiner, `ja` spacing)
  the data differs, and a composed formatter inherits that.
