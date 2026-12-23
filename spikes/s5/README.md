# SPK-S5: native tab bar spike

A native `UITabBar` overlaid on the `WKWebView`, driven by a small Capacitor
plugin (`ios/NavChromeSpike.swift`). The test page is `web/index.html`.

The spike is not part of the production shell. To try it:

1. Add `spikes/s5/ios/NavChromeSpike.swift` to the App target in
   `apps/ios/App/App.xcodeproj`.
2. Return the container view controller it provides from `CapacitorView.swift`.
   `ios/wire-in.patch` is the exact diff of those two edits against the shell at
   the time of the spike (it may need adjusting if the shell has changed).
3. Run `spikes/s5/run.sh <simulator-udid>`. It syncs Capacitor, copies the spike
   page into the web bundle, builds and installs the app on the simulator.

Revert the shell edits afterwards (`git checkout apps/ios`).

Findings (iOS 26.3 simulator only): no layout jump on show or hide or with the
keyboard, Liquid Glass over web content, correct safe areas on iPhone landscape
and iPad, tab switch lag within a frame. Recommendation: keep the native tab
bar.
