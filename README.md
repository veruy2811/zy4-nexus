# ZY4 Nexus

Self-hosted game-server hosting platform. Original control-plane architecture, MySQL persistence, Redis and Docker-based node orchestration.

**Current release: 0.4.0-dev.** This is actively developed and is not yet a complete production hosting panel.

## Included

- Nginx web server and reverse proxy for the web panel and API (including WebSocket upgrade support)
- Docker Compose with MySQL 8.4 LTS and Redis 7
- MySQL connection pool, readiness checks and ordered schema migrations
- Registration, login, logout and first-user administrator bootstrap
- Responsive browser UI with authenticated session, user server dashboard, start/stop/restart controls, node enrollment, Egg import and basic admin server provisioning
- Scrypt password hashing, signed access tokens and process-local rate limits
- Audit records and administrator user management
- Node enrollment, encrypted node control credentials, authenticated heartbeat and per-node Docker image approval records
- Go node daemon with exact image/environment allowlists, resource limits, bridge networking and hardened managed container defaults
- Administrator server provisioning and user-owned server lifecycle, including Linux Egg startup commands executed inside the approved container image
- TCP/UDP port allocations, persistent Docker volumes and validated startup templates

## Requirements

Linux server, Docker Engine, Docker Compose plugin, Git and OpenSSL.

## Install

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/veruy2811/zy4-nexus/main/scripts/install.sh)
```

On each game node, after creating the node in the admin panel and approving its runtime and installer images, install the daemon with:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/veruy2811/zy4-nexus/main/scripts/install-node.sh)
```

The node installer asks for the one-time node token, exact image allowlist, Egg environment keys and TLS certificate paths. Restrict the daemon port to the panel/API host with your firewall. To update a node daemon while preserving its configuration, run `bash <(curl -fsSL https://raw.githubusercontent.com/veruy2811/zy4-nexus/main/scripts/update-node.sh)`.

The installer generates separate MySQL root/application passwords, Redis password, JWT secret and node-token encryption key. The web Nginx container proxies `/api/*`, `/health` and `/ready` to the private API service. Only the web service is published on localhost by default; the API, MySQL and Redis have no published host ports. Configure TLS at a host-level Nginx or another trusted TLS edge before allowing remote access. Never expose MySQL, Redis or the Docker socket publicly.

## Database

MySQL 8.4 LTS is the only supported application database. Data persists in the `mysql_data` Docker volume. Migrations are applied in filename order and guarded by a MySQL advisory lock. MySQL is accessible only on the private Compose network.

The PostgreSQL-to-MySQL switch does not automatically convert an existing PostgreSQL volume. The installer does not delete the old PostgreSQL volume. Existing installations containing accounts or server records need a separately planned export/import before removing the old database volume.

## Development and tests

```bash
cd apps/api
npm install
JWT_ACCESS_SECRET=$(openssl rand -hex 32) npm test

cd ../../services/daemon
go test ./...
go vet ./...
```

CI runs database integration tests against MySQL 8.4, including migration idempotency, parameter binding, foreign keys and unique port allocation.

## Security and limitations

- Never mount the Docker socket into the public API or web container.
- The daemon Docker socket is root-equivalent.
- Rate limiting is process-local; use a shared limiter before scaling API replicas.
- Browser log console is available (output-only), and the file browser supports read-only directory listing and text preview. File editing, upload, delete, backups, scheduler, billing, complete Egg compatibility, and production validation remain under development. Egg startup commands run inside approved Linux containers; installation scripts run in disposable, resource-limited helper containers with access only to the server volume.
- The installer has not yet been validated on a clean production host. Do not expose this development build publicly.
