# ZY4 Nexus

Self-hosted game-server hosting platform. Original control-plane architecture, PostgreSQL persistence, Docker-based node orchestration.

**Current release: 0.3.0-dev — identity and initial node registry/heartbeat.** This is not yet a complete production hosting panel.

## Included now

- Docker Compose stack with PostgreSQL 16 and Redis 7
- API liveness and PostgreSQL readiness endpoints
- First-user registration becomes the initial administrator
- Email/password registration and login
- Scrypt password hashing and short-lived signed access tokens
- Basic IP-based authentication rate limits
- Audit records for authentication and administrator actions
- SQL migration tracking
- Administrator node registry and one-time node token issuance
- SHA-256 node token verification plus AES-256-GCM encrypted control-token storage
- Authenticated heartbeat endpoint and automatic offline detection after missed heartbeats
- Administrator server provisioning through the node daemon
- User-owned server listing and start/stop/delete lifecycle endpoints
- Go daemon heartbeat client reporting Docker version, CPU cores, host memory and managed container count
- Go daemon container operations with exact image allowlist and resource caps

## Requirements

- Linux server, Docker Engine and Docker Compose plugin
- Git and OpenSSL for the installer

## Install

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/veruy2811/zy4-nexus/main/scripts/install.sh)
```

Default web/API bindings are localhost only. Configure a TLS reverse proxy before allowing remote access. Never expose PostgreSQL, Redis, or the Docker socket publicly.

## Node API

- `GET /api/v1/admin/nodes` — list nodes (admin bearer token)
- `POST /api/v1/admin/nodes` — register node with `{ "name": "Node SG", "fqdn": "https://node.example.com/" }`
- `POST /api/v1/admin/nodes/{id}/rotate-token` — rotate node token (admin bearer token)
- `PATCH /api/v1/admin/nodes/{id}/status` — set `{ "status": "active" }` or `{ "status": "disabled" }`
- `POST /api/v1/node/heartbeat` — daemon heartbeat (node bearer token)

The raw node token is returned only once at creation/rotation. Store it securely; the API stores a SHA-256 verifier and an AES-256-GCM encrypted copy for outbound daemon control. `NODE_TOKEN_ENCRYPTION_KEY` must be kept backed up: losing it prevents the API from controlling already-enrolled nodes. A node URL must be HTTPS. The daemon must use a valid TLS certificate; certificate verification must not be disabled.

## Configure a node daemon

Set the following environment values on the node host:

- `NODE_ID`: node UUID returned by the admin node-create endpoint
- `NODE_TOKEN`: one-time node token returned by the same endpoint
- `CONTROL_PLANE_URL`: `https://panel.example.com/api/v1/node/heartbeat`
- `ALLOWED_IMAGES`: comma-separated exact Docker image references
- `MAX_MEMORY_MB` and `MAX_CPUS`: per-container resource ceilings
- `TLS_CERT_FILE` and `TLS_KEY_FILE`: daemon HTTPS certificate and private key

The daemon sends a heartbeat immediately and every 30 seconds. Keep port 4080 on a private management network and firewall it to trusted control-plane sources.

## Server templates API

- `GET /api/v1/templates` — list enabled templates and variable schemas
- `GET /api/v1/admin/templates` — list all templates (admin)
- `POST /api/v1/admin/templates` — create a template with an exact image reference and safe environment schema

Set `ALLOWED_ENV_KEYS` on each node daemon to the comma-separated startup variable names that templates may pass. No arbitrary commands or host bind mounts are supported.

## Server provisioning API

- `GET /api/v1/servers` — list servers owned by the authenticated user
- `POST /api/v1/admin/servers` — create a server for an active user on an online node; accepts `ownerId`, `nodeId`, `name`, `image`, `memoryMb`, and `cpuLimit`
- `GET /api/v1/admin/servers` — administrator server listing
- `POST /api/v1/servers/{id}/start`, `/stop`, and `/restart` — control an owned server
- `POST /api/v1/servers/{id}/delete` — delete the managed container and its panel record

Server provisioning supports exact allowlisted images, conservative resource caps, transactional TCP/UDP port reservations, and a Docker named data volume mounted at `/home/container`. The data volume survives stop/start and is deleted when the server is deleted. Admins can create templates with validated startup-variable schemas; node daemons independently enforce an environment-key allowlist. Console streaming and file management are still pending.

## Development and tests

```bash
cd apps/api
npm install
JWT_ACCESS_SECRET=$(openssl rand -hex 32) npm test

cd ../../services/daemon
go test ./...
go vet ./...
```

## Security and limitations

- Node registration and heartbeat exist, but API-to-daemon server lifecycle orchestration is not yet integrated.
- The daemon Docker socket is root-equivalent. Never mount it into the public API or web container.
- Node URL and heartbeat use HTTPS; use publicly trusted or explicitly trusted certificates.
- Rate limiting is process-local; deploy a shared limiter before multiple API replicas.
- Refresh-token/session management, 2FA, server records, console, file manager, backups, billing, and full user/admin UI are not implemented yet.
- The installer has not yet been validated on a clean production host. Do not expose this development build publicly.

See [docs/ROADMAP.md](docs/ROADMAP.md) for planned milestones.
