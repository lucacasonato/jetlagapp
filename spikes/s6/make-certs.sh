#!/bin/sh
# SPIKE S6 (throwaway). Creates, under $S6_DIR:
#   keys/   RSA 2048 bundle-signing key pair (what the plugin verifies)
#   tls/    throwaway CA and a 90-day localhost leaf certificate
#
# Why not the mkcert certificate: its leaf is valid for 825 days. Once the CA
# sits in the Android *system* store, Chromium (WebView) treats it as a known
# root and rejects such a leaf with ERR_CERT_VALIDITY_TOO_LONG (limit: 398
# days). Native code accepts it, WebView fetch() does not.
set -eu

S6_DIR="${S6_DIR:-.local/s6}"
mkdir -p "$S6_DIR/keys" "$S6_DIR/tls"

if [ ! -f "$S6_DIR/keys/private.pem" ]; then
  openssl genrsa -out "$S6_DIR/keys/private.pem" 2048
  openssl rsa -in "$S6_DIR/keys/private.pem" -pubout -out "$S6_DIR/keys/public.pem"
fi

cd "$S6_DIR/tls"
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca-key.pem -out rootCA.pem \
  -days 90 -subj "/CN=jetlag s6 spike CA" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign"
openssl req -newkey rsa:2048 -nodes -keyout key.pem -out leaf.csr -subj "/CN=localhost"
printf '%s\n' \
  "basicConstraints=CA:FALSE" \
  "keyUsage=digitalSignature,keyEncipherment" \
  "extendedKeyUsage=serverAuth" \
  "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1" >leaf.ext
openssl x509 -req -in leaf.csr -CA rootCA.pem -CAkey ca-key.pem -CAcreateserial \
  -out cert.pem -days 90 -extfile leaf.ext
# The S3 container reads the key through a bind mount.
chmod 644 key.pem
