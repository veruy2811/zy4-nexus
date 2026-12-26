# ZY4 Nexus implementation roadmap

Features are marked complete only when they have persistence, authorization, validation, tests and operational behavior.

## Foundation
- [x] MySQL 8.4 LTS and Redis 7 services
- [x] MySQL connection pool, readiness check and advisory-locked migrations
- [x] Localhost-only published ports by default
- [x] Installer with generated MySQL/application secrets
- [x] CI with MySQL integration service

## Identity and control plane
- [x] Registration/login/logout and first-user administrator bootstrap
- [x] Scrypt password hashing and short-lived signed access tokens
- [x] Token-version invalidation and process-local authentication rate limits
- [x] Audit log and administrator user listing/suspension
- [x] Node registry, encrypted node credentials and authenticated heartbeat
- [ ] Shared Redis-backed rate limiting
- [ ] Refresh-token/session management, TOTP 2FA, API keys and password reset
- [ ] Full RBAC, audit viewer and safe last-admin protection

## Compute orchestration
- [x] Go node daemon with TLS enforcement, image allowlist and resource caps
- [x] Authenticated API-to-daemon HTTPS client and container lifecycle
- [x] Server provisioning, TCP/UDP allocations and persistent named volumes
- [x] Server templates and validated startup variables
- [x] Pterodactyl Egg JSON import/export metadata, MySQL persistence and GitHub URL allowlist
- [ ] Pterodactyl Egg runtime compatibility, Docker image policy mapping and isolated installation scripts
- [ ] Node enrollment automation and certificate lifecycle
- [ ] Console streaming and safe command execution
- [ ] File manager with path and permission safeguards

## Operations
- [ ] Backups, restore and scheduled tasks
- [ ] Multi-node scheduling, capacity reporting, metrics and alerts
- [ ] Database provisioning per game server

## Product
- [ ] User dashboard and server management UI
- [ ] Admin control panel
- [ ] Roles/subusers and server sharing
- [ ] Billing, plans, invoices and wallet (optional)
- [ ] Public API/SDK and extension system
