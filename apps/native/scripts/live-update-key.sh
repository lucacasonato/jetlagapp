#!/bin/sh
# Creates a local live-update signing key pair in .local/live-update/ (RSA-2048,
# 05 §1.5). `capacitor.config.ts` puts the public half into the shells you build
# on this machine, and the private half signs test bundles. Release keys are
# made by the product owner and live in CI secrets; this one never leaves your
# machine. Does nothing when the pair exists.
set -eu

dir="$(cd "$(dirname "$0")/../../.." && pwd)/.local/live-update"
if [ ! -f "$dir/private.pem" ]; then
  mkdir -p "$dir"
  openssl genrsa -out "$dir/private.pem" 2048
  openssl rsa -in "$dir/private.pem" -pubout -out "$dir/public.pem"
  echo "wrote $dir. Rebuild the shells to pick up the new public key."
fi
