# ZY4 Nexus implementation roadmap

Features are marked complete only when they have real persistence, authorization, validation, tests, and operational behavior.

## Foundation
- [x] Repository layout and deployment baseline
- [x] API liveness and PostgreSQL readiness endpoints
- [x] PostgreSQL and Redis services
- [x] Localhost-only published ports by default
- [x] Guarded installer and update script
- [x] PostgreSQL migration tracking
- [x] CI workflow and security primitive tests

## Identity and control plane
- [x] Registration and login
- [x] Scrypt password hashing and short-lived signed access tokens
- [x] First-user administrator bootstrap
- [x] Token-version invalidation on logout
- [x] Basic process-local authentication rate limits
- [x] Audit log for authentication and administrator status actions
- [x] Basic administrator user listing and regular-user suspension
- [ ] Shared Redis-backed rate limiting
- [ ] Refresh-token/session management and session listing/revocation
- [ ] TOTP two-factor authentication and recovery codes
- [ ] Full RBAC, API keys, profile management, password reset
- [ ] Admin management, safe last-admin protection, audit viewer

## Compute orchestration
- [x] Initial standalone node daemon with token auth, TLS enforcement, image allowlist, and resource caps\n- [x] Managed-container list/create/start/stop/delete endpoints\n- [ ] Secure panel-to-node enrollment and node heartbeat
- [x] Isolated node daemon (Go) — initial standalone implementation
- [ ] Docker container lifecycle and resource enforcement
- [ ] Server create, reinstall, suspend, delete
- [ ] Console streaming and command execution
- [ ] File operations with path and permission safeguards
- [ ] Ports, allocations, startup variables and templates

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
