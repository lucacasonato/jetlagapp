#!/bin/sh
# SPIKE S6 (throwaway). Lets a rooted (userdebug/AOSP) Android 14+ emulator
# reach https://localhost:<port> served with the spike certificate. Run once
# per emulator boot, then set up `adb reverse` again.
#
#   ANDROID_SERIAL=emulator-5554 sh spikes/s6/android-trust-ca.sh $S6_DIR/tls
#
# Two parts, because there is no single mechanism that covers both stacks:
# - Native code (the plugin's downloads): the CA goes into the system store
#   (tmpfs over /system/etc/security/cacerts, bind-mounted into the Conscrypt
#   APEX path of zygote and system_server).
# - WebView (fetch to the manifest endpoint): Chromium treats system-store
#   roots as public roots and rejects `localhost` (ERR_CERT_NON_UNIQUE_NAME),
#   so the leaf's SPKI hash goes into the WebView command-line file instead.
#   Not idempotent: this overwrites /data/local/tmp/webview-command-line.
set -eu

TLS="$1"
HASH="$(openssl x509 -inform PEM -subject_hash_old -in "$TLS/rootCA.pem" -noout)"
SPKI="$(openssl x509 -in "$TLS/cert.pem" -pubkey -noout |
  openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64)"

adb root >/dev/null
sleep 2
adb push "$TLS/rootCA.pem" "/data/local/tmp/$HASH.0" >/dev/null
adb shell "
set -e
rm -rf /data/local/tmp/cacerts && mkdir -p /data/local/tmp/cacerts
cp /apex/com.android.conscrypt/cacerts/* /data/local/tmp/cacerts/
cp /data/local/tmp/$HASH.0 /data/local/tmp/cacerts/
mount -t tmpfs tmpfs /system/etc/security/cacerts
cp /data/local/tmp/cacerts/* /system/etc/security/cacerts/
chown root:root /system/etc/security/cacerts/*
chmod 644 /system/etc/security/cacerts/*
chcon u:object_r:system_file:s0 /system/etc/security/cacerts/*
for pid in \$(pidof zygote zygote64 system_server); do
  nsenter --mount=/proc/\$pid/ns/mnt -- /bin/mount --bind /system/etc/security/cacerts /apex/com.android.conscrypt/cacerts
done
echo 'chrome --ignore-certificate-errors-spki-list=$SPKI' > /data/local/tmp/webview-command-line
"
echo "system CA $HASH.0 installed, WebView trusts SPKI $SPKI"
