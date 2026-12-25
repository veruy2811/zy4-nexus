#!/usr/bin/env bash
set -Eeuo pipefail
DIR="${ZY4_NEXUS_DIR:-/opt/zy4-nexus}"
[[ "${EUID}" -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
[[ -d "$DIR/.git" ]] || { echo "Installation not found: $DIR" >&2; exit 1; }
command -v openssl >/dev/null 2>&1 || { echo "OpenSSL is required." >&2; exit 1; }
cd "$DIR"
backup="$DIR/.env.backup.$(date +%Y%m%d%H%M%S)"
cp -a .env "$backup"
git fetch --depth=1 origin main
git checkout -B main FETCH_HEAD
random_secret(){ openssl rand -hex 32; }
set_secret(){
 local key="$1" value="$2"
 if grep -q "^$key=" .env; then
  if grep -q "^$key=CHANGE_ME" .env || grep -q "^$key=$" .env; then sed -i "s|^$key=.*|$key=$value|" .env; fi
 else printf '%s=%s\n' "$key" "$value" >> .env; fi
}
set_default(){ local key="$1" value="$2"; grep -q "^$key=" .env || printf '%s=%s\n' "$key" "$value" >> .env; }
set_secret MYSQL_ROOT_PASSWORD "$(random_secret)"
set_secret MYSQL_PASSWORD "$(random_secret)"
set_default MYSQL_DATABASE zy4nexus
set_default MYSQL_USER zy4nexus
chmod 600 .env
docker compose up -d --build
echo "Update applied. Environment backup: $backup"
echo "MySQL 8.4 is now the application database. Existing PostgreSQL data was not migrated or deleted."
