#!/usr/bin/env bash
set -Eeuo pipefail
REPO="https://github.com/veruy2811/zy4-nexus.git"
INSTALL_DIR="${ZY4_NEXUS_DIR:-/opt/zy4-nexus}"
log(){ printf '\033[1;36m[ZY4 Nexus]\033[0m %s\n' "$*"; }
fail(){ printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }
[[ "${EUID}" -eq 0 ]] || fail "Run as root: sudo bash install.sh"
for bin in git docker openssl curl; do command -v "$bin" >/dev/null 2>&1 || fail "$bin is required."; done
docker compose version >/dev/null 2>&1 || fail "Docker Compose plugin is required."
if [[ -e "$INSTALL_DIR" ]]; then
 [[ -d "$INSTALL_DIR/.git" ]] || fail "$INSTALL_DIR exists and is not a Git checkout. Move it aside first."
 log "Existing installation found; updating repository files without deleting volumes."
 git -C "$INSTALL_DIR" fetch --depth=1 origin main
 git -C "$INSTALL_DIR" checkout -B main FETCH_HEAD
else
 log "Cloning ZY4 Nexus into $INSTALL_DIR"
 git clone --depth=1 --branch main "$REPO" "$INSTALL_DIR"
fi
cd "$INSTALL_DIR"
random_secret(){ openssl rand -hex 32; }
[[ -f .env ]] || install -m 600 .env.example .env
set_secret(){
 local key="$1" value="$2"
 if grep -q "^$key=" .env; then
  if grep -q "^$key=CHANGE_ME" .env || grep -q "^$key=$" .env; then sed -i "s|^$key=.*|$key=$value|" .env; fi
 else printf '%s=%s\n' "$key" "$value" >> .env; fi
}
set_default(){ local key="$1" value="$2"; grep -q "^$key=" .env || printf '%s=%s\n' "$key" "$value" >> .env; }
set_secret MYSQL_ROOT_PASSWORD "$(random_secret)"
set_secret MYSQL_PASSWORD "$(random_secret)"
set_secret REDIS_PASSWORD "$(random_secret)"
set_secret JWT_ACCESS_SECRET "$(random_secret)"
set_secret NODE_TOKEN_ENCRYPTION_KEY "$(random_secret)"
set_default MYSQL_DATABASE zy4nexus
set_default MYSQL_USER zy4nexus
chmod 600 .env
log "MySQL 8.4 is used for new installs. Existing PostgreSQL volumes are left untouched; data migration is separate."
docker compose up -d --build
log "Waiting for API readiness..."
for _ in $(seq 1 45); do
 if curl -fsS "http://127.0.0.1:${WEB_PORT:-8080}/ready" >/dev/null; then
  log "API and MySQL are ready."
  log "Web interface: http://127.0.0.1:8080"
  log "API health:     proxied internally by Nginx at /health"
  exit 0
 fi
 sleep 2
done
docker compose ps
fail "API did not become ready. Inspect logs: cd $INSTALL_DIR && docker compose logs --tail=100"
