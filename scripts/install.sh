#!/usr/bin/env bash
set -Eeuo pipefail

REPO="https://github.com/veruy2811/zy4-nexus.git"
INSTALL_DIR="${ZY4_NEXUS_DIR:-/opt/zy4-nexus}"

log() { printf '\033[1;36m[ZY4 Nexus]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }

[[ "${EUID}" -eq 0 ]] || fail "Run as root: sudo bash install.sh"
command -v git >/dev/null 2>&1 || fail "Git is required. Install git first."
command -v docker >/dev/null 2>&1 || fail "Docker Engine is required. Install Docker Engine and Compose plugin first."
docker compose version >/dev/null 2>&1 || fail "Docker Compose plugin is required."

if [[ -e "$INSTALL_DIR" ]]; then
  [[ -d "$INSTALL_DIR/.git" ]] || fail "$INSTALL_DIR exists and is not a Git checkout. Move it aside first."
  log "Existing installation found; updating repository files without deleting data."
  git -C "$INSTALL_DIR" fetch --depth=1 origin main
  git -C "$INSTALL_DIR" checkout -B main FETCH_HEAD
else
  log "Cloning ZY4 Nexus into $INSTALL_DIR"
  git clone --depth=1 --branch main "$REPO" "$INSTALL_DIR"
fi

cd "$INSTALL_DIR"
if [[ ! -f .env ]]; then
  install -m 600 .env.example .env
  random_secret() { openssl rand -hex 32; }
  command -v openssl >/dev/null 2>&1 || fail "OpenSSL is required to generate installation secrets."
  db_pass="$(random_secret)"
  redis_pass="$(random_secret)"
  jwt_secret="$(random_secret)"
  node_token_key="$(random_secret)"
  sed -i \
    -e "s/CHANGE_ME_LONG_RANDOM_PASSWORD/$db_pass/" \
    -e "s/CHANGE_ME_ANOTHER_LONG_RANDOM_PASSWORD/$redis_pass/" \
    -e "s/CHANGE_ME_64_HEX_CHARACTERS_MINIMUM/$jwt_secret/" \
    -e "s/CHANGE_ME_ANOTHER_64_HEX_CHARACTERS/$node_token_key/" .env
  log "Generated private environment file at $INSTALL_DIR/.env"
else
  log "Keeping existing .env configuration."
  if ! grep -q "^NODE_TOKEN_ENCRYPTION_KEY=" .env; then
    printf "\\nNODE_TOKEN_ENCRYPTION_KEY=%s\\n" "$(openssl rand -hex 32)" >> .env
    log "Added node token encryption key to existing .env."
  fi
fi

chmod 600 .env
docker compose up -d --build
log "Waiting for API health check..."
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:4000/health >/dev/null; then
    log "API is healthy."
    log "Web interface: http://127.0.0.1:8080"
    log "API health:     http://127.0.0.1:4000/health"
    exit 0
  fi
  sleep 2
done

docker compose ps
fail "API did not become healthy. Inspect logs with: cd $INSTALL_DIR && docker compose logs --tail=100"
