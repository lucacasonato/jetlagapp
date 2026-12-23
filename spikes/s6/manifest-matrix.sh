#!/bin/sh
# SPIKE S6 (throwaway). Asks the manifest endpoint what it would offer to
# shells with different native build and bridge versions.
#   S6_DIR=/tmp/s6 sh spikes/s6/manifest-matrix.sh
S6_DIR="${S6_DIR:-.local/s6}"

ask() {
  # $1 native build, $2 bridge, $3 channel, $4 excluded bundle ids
  status="$(curl -s --cacert "$S6_DIR/tls/rootCA.pem" -o "$S6_DIR/out.json" -w '%{http_code}' \
    "https://localhost:9544/v1/app/bundle?platform=android&native=$1&bridge=$2&channel=$3&device=d1&exclude=$4")"
  offer="$(sed -n 's/.*"bundleId":"\([^"]*\)".*/\1/p' "$S6_DIR/out.json")"
  echo "build=$1 bridge=$2 channel=$3 -> $status ${offer:--}"
}

ask 1 1.0 production ""
ask 1 1.5 production ""
ask 2 1.0 production ""
ask 2 1.7 production ""
ask 1 2.0 production ""
ask 1 3.0 production ""
ask 1 1.0 beta ""
