#!/bin/sh
# SPIKE S2 (throwaway). Builds a scratch Capacitor app from the NAT-01 shells
# plus the S2 plugins, outside the repository. Nothing in apps/ changes.
#
#   S2_DIR=/tmp/s2 sh spikes/s2/setup-app.sh
#
# Needs $S2_DIR/www (make-www.sh). Then build with build-ios.sh / build-android.sh.
set -eu

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
S2_DIR="${S2_DIR:-/tmp/s2}"
APP="$S2_DIR/app"

rm -rf "$APP"
mkdir -p "$APP/native"
rsync -a --exclude build --exclude .gradle "$ROOT/apps/android/" "$APP/android/"
rsync -a --exclude build "$ROOT/apps/ios/" "$APP/ios/"
cp -R "$S2_DIR/www" "$APP/native/www"

cat >"$APP/native/package.json" <<'JSON'
{
  "name": "s2-app",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "dependencies": {
    "@capacitor/android": "9.2.1",
    "@capacitor/core": "9.2.1",
    "@capacitor/ios": "9.2.1"
  },
  "devDependencies": {
    "@capacitor/cli": "9.2.1",
    "typescript": "7.1.2"
  }
}
JSON
cat >"$APP/native/capacitor.config.ts" <<'TS'
import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "dev.lcas.jetlagapp",
  appName: "Jet Lag S2",
  webDir: "www",
  ios: { path: "../ios" },
  android: { path: "../android", allowMixedContent: true },
  experimental: { ios: { spm: { swiftToolsVersion: "6.0" } } },
};
export default config;
TS
pnpm --dir "$APP/native" install --ignore-workspace

# iOS: add PackSpike.swift to the App target, use PackViewController, allow
# cleartext to localhost (the test server).
cp "$HERE/ios/PackSpike.swift" "$APP/ios/App/App/PackSpike.swift"
cat >"$APP/ios/App/App/CapacitorView.swift" <<'SWIFT'
import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        PackViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
SWIFT
python3 - "$APP/ios/App/App.xcodeproj/project.pbxproj" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
def after(anchor, add):
    global s
    i = s.index(anchor)
    j = s.index("\n", i) + 1
    s = s[:j] + add + "\n" + s[j:]
after("9575E849302683D7004C1ED7 /* SceneDelegate.swift in Sources */ = {",
      "\t\tA5C0FFEE00000000000000B2 /* PackSpike.swift in Sources */ = {isa = PBXBuildFile; fileRef = A5C0FFEE00000000000000A2 /* PackSpike.swift */; };")
after("9575E848302683D5004C1ED7 /* SceneDelegate.swift */ = {",
      "\t\tA5C0FFEE00000000000000A2 /* PackSpike.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = PackSpike.swift; sourceTree = \"<group>\"; };")
after("9575E846302683BC004C1ED7 /* CapacitorView.swift */,",
      "\t\t\t\tA5C0FFEE00000000000000A2 /* PackSpike.swift */,")
after("9575E847302683C1004C1ED7 /* CapacitorView.swift in Sources */,",
      "\t\t\t\tA5C0FFEE00000000000000B2 /* PackSpike.swift in Sources */,")
open(p, "w").write(s)
PY
PLIST="$APP/ios/App/App/Info.plist"
/usr/libexec/PlistBuddy -c "Add :NSAppTransportSecurity dict" "$PLIST"
/usr/libexec/PlistBuddy -c "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true" "$PLIST"

# Android: plugin, web client, cleartext to localhost in the debug config.
JAVA="$APP/android/app/src/main/java/dev/lcas/jetlagapp"
cp "$HERE/android/PackSpikePlugin.java" "$HERE/android/PackWebViewClient.java" "$JAVA/"
cat >"$JAVA/MainActivity.java" <<'JAVA'
package dev.lcas.jetlagapp;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PackSpikePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getBridge().setWebViewClient(new PackWebViewClient(getBridge()));
    }
}
JAVA
cat >"$APP/android/app/src/debug/res/xml/network_security_config.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">localhost</domain>
  </domain-config>
</network-security-config>
XML

(cd "$APP/native" && pnpm exec cap sync)
echo "scratch app: $APP"
