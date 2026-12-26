#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

REPO="https://github.com/veruy2811/zy4-nexus.git"
SERVICE="zy4-nexus-node"
ENV_DIR="/etc/zy4-nexus"
ENV_FILE="$ENV_DIR/node.env"
BIN="/usr/local/bin/zy4-nexus-daemon"
UNIT="/etc/systemd/system/$SERVICE.service"
GO_VERSION="1.23.12"

log(){ printf '\033[1;36m[ZY4 Nexus Node]\033[0m %s\n' "$*"; }
fail(){ printf '\033[1;31m[ERROR]\033[0m %s\n' "$*" >&2; exit 1; }
[[ "$EUID" -eq 0 ]] || fail "Run as root: sudo bash install-node.sh"
for bin in curl git tar systemctl docker openssl sha256sum awk; do command -v "$bin" >/dev/null 2>&1 || fail "$bin is required."; done
systemctl is-system-running >/dev/null 2>&1 || [[ "$(systemctl is-system-running 2>/dev/null || true)" == "degraded" ]] || fail "systemd is required."
docker info >/dev/null 2>&1 || fail "Docker Engine is not running or this user cannot access it."

UPDATE_ONLY=0
[[ "${1:-}" == "--update" ]] && UPDATE_ONLY=1
if [[ "$UPDATE_ONLY" -eq 1 ]]; then
  [[ -f "$ENV_FILE" && -f "$UNIT" ]] || fail "Node daemon is not installed; run install-node.sh without --update first."
else
  if [[ -e "$ENV_FILE" && ! -f "$UNIT" ]]; then
    cp -a "$ENV_FILE" "$ENV_FILE.incomplete-backup.$(date +%Y%m%d%H%M%S)"
    log "Found an incomplete previous setup; a backup of node.env was kept."
  elif [[ -e "$ENV_FILE" ]]; then
    fail "$ENV_FILE already exists. Use install-node.sh --update to update the binary without changing configuration."
  fi
fi

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) GO_ARCH="amd64" ;;
  aarch64|arm64) GO_ARCH="arm64" ;;
  *) fail "Unsupported CPU architecture: $ARCH" ;;
esac

export PATH="/usr/local/go/bin:$PATH"
TMP="$(mktemp -d)"
cleanup(){ rm -rf "$TMP"; }
trap cleanup EXIT

if ! command -v go >/dev/null 2>&1 || [[ "$(go version 2>/dev/null || true)" != *"go$GO_VERSION"* ]]; then
  log "Installing Go $GO_VERSION for $GO_ARCH..."
  curl -fsSL "https://go.dev/dl/go${GO_VERSION}.linux-${GO_ARCH}.tar.gz" -o "$TMP/go.tar.gz"
  rm -rf /usr/local/go
  tar -C /usr/local -xzf "$TMP/go.tar.gz"
fi
export PATH="/usr/local/go/bin:$PATH"
go version

if [[ "$UPDATE_ONLY" -eq 0 ]]; then
  read -r -s -p "NODE_TOKEN dari panel (token hanya tampil sekali): " NODE_TOKEN
  printf '\n'
  [[ "${#NODE_TOKEN}" -ge 48 && "$NODE_TOKEN" != *$'\n'* ]] || fail "NODE_TOKEN minimal 48 karakter."
  read -r -p "ALLOWED_IMAGES (pisahkan dengan koma, wajib exact image ref): " ALLOWED_IMAGES
  [[ -n "$ALLOWED_IMAGES" ]] || fail "ALLOWED_IMAGES tidak boleh kosong."
  read -r -p "ALLOWED_ENV_KEYS (contoh SERVER_MEMORY,SERVER_JARFILE,EULA,VERSION): " ALLOWED_ENV_KEYS
  read -r -p "LISTEN_ADDR [0.0.0.0:4080]: " LISTEN_ADDR
  LISTEN_ADDR="${LISTEN_ADDR:-0.0.0.0:4080}"
  read -r -p "MAX_MEMORY_MB [8192]: " MAX_MEMORY_MB
  MAX_MEMORY_MB="${MAX_MEMORY_MB:-8192}"
  read -r -p "MAX_CPUS [4]: " MAX_CPUS
  MAX_CPUS="${MAX_CPUS:-4}"
  read -r -p "NODE_ID dari panel: " NODE_ID
  read -r -p "CONTROL_PLANE_URL (https://panel.example.com/api/v1/node/heartbeat): " CONTROL_PLANE_URL
  [[ "$NODE_ID" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$ ]] || fail "NODE_ID harus UUID yang valid."
  [[ "$CONTROL_PLANE_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/api/v1/node/heartbeat$ ]] || fail "CONTROL_PLANE_URL harus URL HTTPS endpoint heartbeat panel."

  TLS_CERT_FILE=""
  TLS_KEY_FILE=""
  if [[ "$LISTEN_ADDR" != "127.0.0.1:4080" ]]; then
    read -r -p "Hostname publik node (harus sama dengan FQDN di panel): " NODE_PUBLIC_HOSTNAME
    [[ "$NODE_PUBLIC_HOSTNAME" =~ ^[A-Za-z0-9.-]+$ ]] || fail "Hostname node tidak valid."
    read -r -p "Path TLS certificate (fullchain): " TLS_CERT_FILE
    read -r -p "Path TLS private key: " TLS_KEY_FILE
    [[ -f "$TLS_CERT_FILE" && -r "$TLS_CERT_FILE" ]] || fail "TLS certificate tidak ditemukan/tidak bisa dibaca."
    [[ -f "$TLS_KEY_FILE" && -r "$TLS_KEY_FILE" ]] || fail "TLS private key tidak ditemukan/tidak bisa dibaca."
    openssl x509 -in "$TLS_CERT_FILE" -noout -checkend 86400 >/dev/null || fail "TLS certificate kedaluwarsa atau akan kedaluwarsa dalam 24 jam."
    openssl x509 -in "$TLS_CERT_FILE" -noout -checkhost "$NODE_PUBLIC_HOSTNAME" >/dev/null || fail "TLS certificate tidak cocok dengan hostname node."
    openssl pkey -in "$TLS_KEY_FILE" -passin pass: -noout >/dev/null 2>&1 || fail "TLS private key harus valid dan tidak dienkripsi dengan password."
    CERT_PUB="$(openssl x509 -in "$TLS_CERT_FILE" -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum | awk '{print $1}')"
    KEY_PUB="$(openssl pkey -in "$TLS_KEY_FILE" -pubout -outform DER -passin pass: | sha256sum | awk '{print $1}')"
    [[ "$CERT_PUB" == "$KEY_PUB" ]] || fail "TLS certificate dan private key tidak cocok."
  fi

  [[ "$MAX_MEMORY_MB" =~ ^[0-9]+$ && "$MAX_MEMORY_MB" -ge 256 ]] || fail "MAX_MEMORY_MB harus angka minimal 256."
  [[ "$MAX_CPUS" =~ ^[0-9]+([.][0-9]+)?$ ]] || fail "MAX_CPUS harus angka desimal."
  awk -v value="$MAX_CPUS" 'BEGIN { exit !(value >= 0.25) }' || fail "MAX_CPUS minimal 0.25."
  [[ "$LISTEN_ADDR" != *$'\n'* && "$ALLOWED_IMAGES" != *$'\n'* && "$ALLOWED_ENV_KEYS" != *$'\n'* ]] || fail "Nilai konfigurasi tidak boleh berisi newline."
  [[ "$TLS_CERT_FILE" =~ ^/[A-Za-z0-9_./-]+$ && "$TLS_KEY_FILE" =~ ^/[A-Za-z0-9_./-]+$ ]] || fail "Path TLS harus absolute dan hanya berisi karakter aman."
  install -d -m 700 "$ENV_DIR"
  {
    printf 'NODE_TOKEN=%s\n' "$NODE_TOKEN"
    printf 'ALLOWED_IMAGES=%s\n' "$ALLOWED_IMAGES"
    printf 'ALLOWED_ENV_KEYS=%s\n' "$ALLOWED_ENV_KEYS"
    printf 'LISTEN_ADDR=%s\n' "$LISTEN_ADDR"
    printf 'MAX_MEMORY_MB=%s\n' "$MAX_MEMORY_MB"
    printf 'MAX_CPUS=%s\n' "$MAX_CPUS"
    printf 'NODE_ID=%s\n' "$NODE_ID"
    printf 'CONTROL_PLANE_URL=%s\n' "$CONTROL_PLANE_URL"
    printf 'TLS_CERT_FILE=%s\n' "$TLS_CERT_FILE"
    printf 'TLS_KEY_FILE=%s\n' "$TLS_KEY_FILE"
  } > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
fi

log "Fetching current ZY4 Nexus source..."
git clone --depth=1 --branch main "$REPO" "$TMP/zy4-nexus"
log "Building Go node daemon..."
(
  cd "$TMP/zy4-nexus/services/daemon"
  CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$TMP/zy4-nexus-daemon" .
)
install -m 0755 "$TMP/zy4-nexus-daemon" "$BIN"

if [[ "$UPDATE_ONLY" -eq 0 ]]; then
  cat > "$UNIT" <<'UNIT'
[Unit]
Description=ZY4 Nexus Node Daemon
Wants=network-online.target
After=network-online.target docker.service
Requires=docker.service

[Service]
Type=simple
User=root
EnvironmentFile=/etc/zy4-nexus/node.env
ExecStart=/usr/local/bin/zy4-nexus-daemon
Restart=on-failure
RestartSec=5
LimitNOFILE=65535
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=read-only
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
ProtectKernelLogs=true
ProtectHostname=true
LockPersonality=true
RestrictSUIDSGID=true
RestrictRealtime=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
SystemCallArchitectures=native

[Install]
WantedBy=multi-user.target
UNIT
  chmod 644 "$UNIT"
fi

systemctl daemon-reload
systemctl enable "$SERVICE"
systemctl restart "$SERVICE"
sleep 2
systemctl is-active --quiet "$SERVICE" || { systemctl status "$SERVICE" --no-pager; fail "Node daemon failed to start. Check journalctl -u $SERVICE."; }
log "Node daemon is installed and running."
log "Service status: systemctl status $SERVICE"
log "Logs: journalctl -u $SERVICE -f"
log "Firewall: allow TCP for the configured LISTEN_ADDR only from the panel/API host. Do not expose Docker socket."
if [[ "$UPDATE_ONLY" -eq 1 ]]; then
  log "Binary updated; existing node.env and TLS settings were preserved."
else
  log "Environment saved with permissions 600 at $ENV_FILE."
  log "Make sure every Egg runtime and installer image is present in ALLOWED_IMAGES and approved for this node."
fi
