# ZY4 Nexus API reference

Base URL: `/api/v1`. JSON request bodies require `Content-Type: application/json`.

## Database

The control plane uses MySQL 8.4 LTS. Configure `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and `DB_PASSWORD`; Docker Compose supplies them from the private MySQL service. Migrations run automatically at API startup and use a MySQL advisory lock.

## Public endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Process liveness |
| GET | `/ready` | MySQL readiness |
| POST | `/api/v1/auth/register` | Create account |
| POST | `/api/v1/auth/login` | Sign in |
| GET | `/api/v1/auth/me` | Current account |
| POST | `/api/v1/auth/logout` | Revoke current account access tokens |

The first account is assigned `admin` atomically using a MySQL named lock. Later accounts receive `user`. Password length is 12–128 characters. Login returns `data.accessToken`; send it as `Authorization: Bearer <token>`.

## Administrator endpoints

All require an active administrator bearer token.

- `GET /api/v1/admin/users?page=1&limit=25&search=` — paginated account listing
- `PATCH /api/v1/admin/users/{uuid}/status` — activate or suspend a regular user
- `GET /api/v1/admin/nodes` — list nodes
- `POST /api/v1/admin/nodes` — enroll a node with `{ "name": "Node SG", "fqdn": "https://node.example.com/" }`
- `POST /api/v1/admin/nodes/{uuid}/rotate-token` — rotate node token
- `PATCH /api/v1/admin/nodes/{uuid}/status` — activate or disable a node
- `GET /api/v1/admin/nodes/{uuid}/images` — list per-node approved Docker image references
- `POST /api/v1/admin/nodes/{uuid}/images` — approve `{ "image": "ghcr.io/vendor/image:tag" }` for a node
- `DELETE /api/v1/admin/nodes/{uuid}/images/{approvalUuid}` — revoke an image approval
- `GET /api/v1/admin/templates` and `POST /api/v1/admin/templates` — manage templates
- `GET /api/v1/admin/servers` — list servers
- `POST /api/v1/admin/servers` — provision a server for an active user

## User endpoints

- `GET /api/v1/auth/me` — current account
- `GET /api/v1/templates` — enabled templates
- `GET /api/v1/servers` — owned servers
- `POST /api/v1/servers/{uuid}/start|stop|restart|delete` — manage an owned server
- `POST /api/v1/servers/{uuid}/console-ticket` — issue a single-use 30-second WebSocket ticket for the owned server console
- `GET /api/v1/servers/{uuid}/console?ticket=...` — WebSocket log stream; output-only, no shell or command input

Provisioning accepts ownerId, nodeId, name, image or templateId/environment, memoryMb, cpuLimit and optional TCP/UDP port allocations. The exact resolved image must have an active approval record for the selected node and must independently match that node daemon's `ALLOWED_IMAGES` allowlist. A UI dropdown is not a security boundary; the API checks approval on every create request. Each server receives a named Docker volume mounted at `/home/container`.

## Node heartbeat

`POST /api/v1/node/heartbeat` is daemon-only and requires its bearer token. The API stores a SHA-256 verifier and an AES-256-GCM encrypted copy for outbound daemon requests. Back up `NODE_TOKEN_ENCRYPTION_KEY`.

## Operations

MySQL is reachable only on the private Compose network; do not publish port 3306. The default Compose setting permits RSA public-key retrieval for MySQL 8.4 authentication on this isolated network. If you configure verified TLS for the database connection, set `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=false`. Back up the `mysql_data` volume and node-token encryption key. Existing PostgreSQL data is not automatically migrated.


## Nginx reverse proxy

The `web` container runs Nginx and serves the web root. It proxies `/api/`, `/health` and `/ready` to the API over the private Compose network. Upgrade headers and long read timeouts are configured for WebSocket console streams. The API has no published host port; the web container is the only published application entry point. The default host binding is `127.0.0.1:8080`. Put a TLS-enabled host Nginx or equivalent edge proxy in front of this endpoint for public access. Do not publish the API, MySQL or Redis ports.


## Live console

The browser first requests a short-lived, single-use console ticket using its normal bearer-authenticated API request, then opens the returned WebSocket path with that ticket. The API verifies server ownership again before connecting to the node daemon over HTTPS. The daemon streams only Docker stdout/stderr for a ZY4-managed container. The stream is read-only and does not execute commands. Nginx proxies WebSocket upgrades and disables response buffering for API streams.


## Pterodactyl Egg compatibility

- `POST /api/v1/admin/eggs/import` — import a Pterodactyl Egg JSON object as `{"egg": {...}, "nestName": "Minecraft"}`. The optional `nestName` overrides the import grouping.
- `POST /api/v1/admin/eggs/import-url` — import from a public GitHub blob or raw URL. Only HTTPS `github.com` blob and `raw.githubusercontent.com` URLs are accepted; redirects and other hosts are rejected.
- `GET /api/v1/admin/eggs` — list imported Eggs and their retained configuration metadata.
- `GET /api/v1/admin/eggs/{uuid}/export` — export the original imported Egg JSON.
- `GET /api/v1/eggs` — list enabled Eggs for authenticated users.\n- `GET /api/v1/eggs/{uuid}` — fetch one enabled Egg's startup metadata, Docker images and variables for the user-facing Egg browser.

The importer accepts common Pterodactyl Egg v2 fields (name, author, description, startup, docker_images, config, scripts and variables), validates image references and variable definitions, and stores the original JSON in MySQL. Installation scripts and config metadata are retained as **inert data only**: importing an Egg never executes its script. Per-node image approval records are enforced by the API during every server provisioning request. Approval is an additional control-plane policy only: the exact image must also be present in that node daemon's `ALLOWED_IMAGES` configuration. Egg-based provisioning, startup-variable execution, installation scripts and config transformations are not yet wired into server provisioning; these require the subsequent runtime compatibility and sandbox implementation. Templates remain available during this transition.
