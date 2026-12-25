# ZY4 Nexus API reference (0.2.0)

Base URL: `/api/v1`. All JSON request bodies require `Content-Type: application/json`. Responses are JSON and include an `error.code` on failures.

## Public endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Process liveness |
| GET | `/ready` | PostgreSQL readiness |
| POST | `/api/v1/auth/register` | Create account |
| POST | `/api/v1/auth/login` | Sign in |
| GET | `/api/v1/auth/me` | Current account |
| POST | `/api/v1/auth/logout` | Revoke current account's access tokens |

### Register

```json
{ "email": "admin@example.com", "name": "Panel Admin", "password": "use-a-long-unique-password" }
```

The first account is assigned the `admin` role atomically. Every later account receives `user`. Password length must be 12–128 characters.

### Login

```json
{ "email": "admin@example.com", "password": "use-a-long-unique-password" }
```

Successful authentication returns `data.accessToken`. Send it as `Authorization: Bearer <token>`. Tokens expire after one hour. Logout increments the account token version and invalidates all its previously issued access tokens.

## Administrator endpoints

All require a valid bearer token belonging to an active administrator.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/admin/users?page=1&limit=25&search=` | Paginated account listing |
| PATCH | `/api/v1/admin/users/{uuid}/status` | Activate/suspend a regular user |

PATCH body:

```json
{ "status": "suspended" }
```

Only regular users can currently be suspended/reactivated through this endpoint. Admin accounts are deliberately excluded from this first implementation.

## Node management (administrator)

- `GET /api/v1/admin/nodes` — list registered nodes
- `POST /api/v1/admin/nodes` — enroll a node with `{ "name": "Node SG", "fqdn": "https://node.example.com/" }`
- `POST /api/v1/admin/nodes/{uuid}/rotate-token` — rotate its bearer token
- `PATCH /api/v1/admin/nodes/{uuid}/status` — set `active` or `disabled`
- `POST /api/v1/node/heartbeat` — daemon-only authenticated heartbeat

Node tokens are shown once. The API stores a SHA-256 verifier and an AES-256-GCM encrypted control credential. Set `NODE_TOKEN_ENCRYPTION_KEY` to a random 32-byte hexadecimal key and back it up securely. Existing nodes created before encrypted storage must have their token rotated before remote server provisioning.

## Server templates

- `GET /api/v1/templates` — list enabled templates and their variable schemas
- `GET /api/v1/admin/templates` — administrator template list
- `POST /api/v1/admin/templates` — create a template with an exact image reference and validated environment schema

Example template body:

```json
{
  "name": "Minecraft Java",
  "description": "Java edition dedicated server",
  "image": "itzg/minecraft-server:java21",
  "environmentSchema": [
    { "key": "EULA", "label": "Accept EULA", "required": true, "options": ["TRUE","FALSE"] },
    { "key": "VERSION", "label": "Minecraft version", "required": false, "defaultValue": "LATEST" }
  ]
}
```

The node daemon must separately allow each environment key through `ALLOWED_ENV_KEYS`. Values are passed as Docker environment arguments; no arbitrary command or host mount is accepted.

## Server management

- `GET /api/v1/servers` — list servers owned by the authenticated user
- `POST /api/v1/admin/servers` — provision a container for an active user
- `GET /api/v1/admin/servers` — administrator server list
- `POST /api/v1/servers/{uuid}/start` — start an owned server
- `POST /api/v1/servers/{uuid}/stop` — stop an owned server
- `POST /api/v1/servers/{uuid}/restart` — restart an owned server
- `POST /api/v1/servers/{uuid}/delete` — remove an owned server container and record

Provision body:

```json
{
  "ownerId": "user-uuid",
  "nodeId": "node-uuid",
  "name": "My Game Server",
  "templateId": "template-uuid",
  "environment": { "EULA": "TRUE", "VERSION": "LATEST" },
  "memoryMb": 2048,
  "cpuLimit": 1,
  "ports": [
    { "hostPort": 25565, "containerPort": 25565, "protocol": "tcp" },
    { "hostPort": 25565, "containerPort": 25565, "protocol": "udp" }
  ]
}
```

The image must be an exact allowlisted reference on the target node. Port allocations are reserved transactionally and are unique per node/host-port/protocol. Each server gets a Docker named volume mounted at `/home/container`; the volume survives stop/start and is permanently removed when the server is deleted. Node communication uses HTTPS with normal certificate verification. Only administrator accounts can provision servers in this first iteration.

## Status and error codes

- `400 VALIDATION_ERROR`: invalid request fields
- `401 UNAUTHENTICATED` / `INVALID_CREDENTIALS`: authentication required/failed
- `403 FORBIDDEN`: insufficient role
- `404 NOT_FOUND` / `USER_NOT_FOUND`: route or account not found
- `409 EMAIL_EXISTS`: email already registered
- `413`: request body exceeds 16 KiB
- `415`: request is not JSON
- `429 RATE_LIMITED`: endpoint rate limit exceeded
- `500 INTERNAL_ERROR`: unexpected server error

## Operational notes

Rate limiting is in-memory per API process. Do not scale API replicas until a shared Redis-backed limiter is implemented. The API deliberately uses the socket peer IP and does not trust arbitrary `X-Forwarded-For` headers. Configure trusted proxy handling explicitly before relying on client IPs behind a reverse proxy.
