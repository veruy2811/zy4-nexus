#!/usr/bin/env bash
set -Eeuo pipefail
DIR="${ZY4_NEXUS_DIR:-/opt/zy4-nexus}"
[[ "${EUID}" -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
[[ -d "$DIR/.git" ]] || { echo "Installation not found: $DIR" >&2; exit 1; }
cd "$DIR"
backup="$DIR/.env.backup.$(date +%Y%m%d%H%M%S)"
cp -a .env "$backup"
git fetch --depth=1 origin main
git checkout -B main FETCH_HEAD
docker compose up -d --build
echo "Update applied. Environment backup: $backup"
