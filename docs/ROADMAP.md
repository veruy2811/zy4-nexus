# ZY4 Nexus implementation roadmap

This roadmap tracks real implementation work. A feature is not considered complete until it has persistence, authorization, validation, tests, and operational behavior.

## Foundation
- [x] Repository layout and deployment baseline
- [x] API liveness endpoint
- [x] PostgreSQL and Redis services
- [x] Localhost-only published ports by default
- [x] Guarded installer and update script
- [ ] CI, automated tests, migration framework

## Identity and control plane
- [ ] User registration/invitation and login
- [ ] Password hashing, access/refresh token rotation, session revocation
- [ ] TOTP two-factor authentication and recovery codes
- [ ] RBAC, API keys, audit log
- [ ] PostgreSQL migrations and repository layer

## Compute orchestration
- [ ] Secure node enrollment and node heartbeat
- [ ] Isolated node daemon (Go)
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
