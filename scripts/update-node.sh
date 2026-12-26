#!/usr/bin/env bash
set -Eeuo pipefail
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
curl -fsSL https://raw.githubusercontent.com/veruy2811/zy4-nexus/main/scripts/install-node.sh -o "$TMP"
exec bash "$TMP" --update
