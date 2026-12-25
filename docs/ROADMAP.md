# ZY4 Nexus implementation roadmap

Features are marked complete only when they have real persistence, authorization, validation, tests, and operational behavior.

## Foundation
- [x] Repository layout and deployment baseline
- [x] API liveness and PostgreSQL readiness endpoints
- [x] PostgreSQL and Redis services
- [x] Localhost-only published ports by default
- [x] Guarded installer and update script
- [x] PostgreSQL migration tracking
- [x] CI workflow

## Identity and control plane
- [x] Registration and login
- [x] Scrypt password hashing and short-lived signed access tokens
- [x] First-user administrator bootstrap
- [x] Token-version invalidation on logout
- [x] Basic process-local authentication rate limits
- [x] Audit log for authentication and administrator status actions
- [x] Basic administrator user listing and regular-user suspension
- [x] Node registry schema and administrator node enrollment API
- [x] One-time random node token issuance and hash-only storage
- [x] Authenticated node heartbeat endpoint
- [x] Offline detection worker and 90-second heartbeat freshness policy
- [ ] Shared Redis-backed rate limiting
- [ ] Refresh-token/session management and session listing/revocation
- [ ] TOTP two-factor authentication and recovery codes
- [ ] Full RBAC, API keys, profile management, password reset
- [ ] Admin management, safe last-admin protection, audit viewer

## Compute orchestration
- [x] Initial standalone node daemon with token auth, TLS enforcement, image allowlist, and resource caps
- [x] Managed-container list/create/start/stop/delete endpoints
- [x] Daemon heartbeat client with Docker and host capacity metrics
- [x] Authenticated API-to-daemon HTTPS control client with certificate verification
- [ ] Node enrollment automation and certificate lifecycle
- [x] Initial server records integrated with daemon create/start/stop/delete
- [ ] Server create, reinstall, suspend, delete
- [ ] Console streaming and command execution
- [ ] File operations with path and permission safeguards
- [x] TCP/UDP port allocations with per-node uniqueness\n- [x] Persistent named data volumes for servers\n- [x] Initial server template registry and validated startup variables (daemon key allowlist)\n- [ ] Template editing/versioning and curated game-specific presets

## Operations
- [ ] Backups, restore and scheduled tasks
- [ ] Multi-node scheduling and capacity reporting
- [ ] Metrics, alerts and operational logs
- [ ] Database provisioning per game server

## Product
- [ ] User dashboard and server management UI
- [ ] Admin control panel
- [ ] Roles/subusers and server sharing
- [ ] Billing, plans, invoices and wallet (optional module)
- [ ] Public API and SDK
- [ ] Extension system with explicit permission boundaries
