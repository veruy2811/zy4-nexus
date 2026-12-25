# ZY4 Nexus

Self-hosted game-server hosting platform foundation. Original control-plane architecture, PostgreSQL persistence, Docker-based deployment.

**Current release: 0.2.0 — Identity/API foundation.** This is not yet a complete production hosting panel. Node orchestration and server-management features are still in development.

## Included now

- Docker Compose stack with PostgreSQL 16 and Redis 7
- API liveness and PostgreSQL readiness endpoints
- First-user registration becomes the initial administrator (serialized with a PostgreSQL advisory lock)
- Email/password registration and login
- Scrypt password hashing, signed short-lived access tokens, token-version invalidation on logout
- Basic IP-based authentication rate limits
- Audit records for registration, login, and logout
- SQL migration tracking
- CI test workflow for security primitives

## Requirements

- Linux server, Docker Engine and Docker Compose plugin
- Git and OpenSSL for the installer

## Install

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/veruy2811/zy4-nexus/main/scripts/install.sh)
```

Default bindings are localhost only:
- Web: `http://127.0.0.1:8080`
- API: `http://127.0.0.1:4000`

Configure a TLS reverse proxy before allowing remote access. Never expose PostgreSQL, Redis, or the Docker socket publicly.

## API

All request bodies must use `Content-Type: application/json`.

- `GET /health` — process liveness
- `GET /ready` — PostgreSQL readiness
- `POST /api/v1/auth/register` — `{ "email", "name", "password" }`
- `POST /api/v1/auth/login` — `{ "email", "password" }`
- `GET /api/v1/auth/me` — requires `Authorization: Bearer <accessToken>`
- `POST /api/v1/auth/logout` — requires bearer token; invalidates all current access tokens for that user

Password policy: 12–128 characters. Access tokens currently expire after one hour. The first registered account receives the admin role; later accounts are regular users.

## Development and tests

```bash
cd apps/api
npm install
JWT_ACCESS_SECRET=$(openssl rand -hex 32) npm test
```

## Security/limitations

- Rate limiting is process-local; deploy a shared limiter before running multiple API replicas.
- Access tokens are short-lived bearer tokens; refresh-token/session management and 2FA are not implemented yet.
- Do not trust client-supplied `X-Forwarded-For` unless a trusted reverse proxy is configured in front of the API.
- Node enrollment, daemon authentication, Docker orchestration, file manager, console, billing, and the full user/admin UI are not implemented yet.
- Back up PostgreSQL volumes before upgrades. The installer retains the existing `.env` and Docker volumes.

See [docs/ROADMAP.md](docs/ROADMAP.md) for planned milestones.
