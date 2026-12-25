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
