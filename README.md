# ZY4 Nexus

Self-hosted game-server hosting management platform. Docker-based, multi-node architecture, original interface.

> **Development status:** foundation release. The repository is being built incrementally. Do not expose an unfinished deployment to the public internet.

## Architecture

- `apps/api`: HTTP API and health endpoint
- `apps/web`: initial web entry point
- `services/daemon`: planned node agent; Docker operations will be isolated here
- PostgreSQL 16 and Redis 7
- Docker Compose for deployment

## Requirements

- Linux server (Ubuntu 22.04/24.04 or Debian 12 recommended)
- Docker Engine and Docker Compose plugin
- 2 GB RAM minimum for development; more for production workloads

## Quick start

```bash
cp .env.example .env
# Replace every placeholder secret in .env before deployment.
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:4000/health
```

The API is bound to localhost by default. Put a TLS reverse proxy in front of the web/API services before remote access.

## Installer

The installer is being developed alongside the deployment layout. Review `scripts/install.sh` before running it on a production host.

## Security principles

- Never expose the Docker socket to the public API or web application.
- Node agents will authenticate panel requests using per-node credentials.
- Secrets must be unique per installation and must not be committed.
- Backups and customer server data are retained by default during upgrades/removal.

## License

Proprietary project. Add a license before redistributing.
