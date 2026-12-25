# ZY4 Nexus Node Daemon

The node daemon is the only component intended to invoke Docker operations. The panel API must communicate with it over authenticated HTTPS; never expose the Docker socket to the panel API.

## Current endpoints

- `GET /health`: checks Docker Engine availability. No bearer token required.
- `GET /v1/containers`: list only containers labeled as ZY4-managed.
- `POST /v1/containers`: create a container from an exact image allowlist entry.
- `POST /v1/containers/{name}/start`
- `POST /v1/containers/{name}/stop`
- `DELETE /v1/containers/{name}`

All `/v1/*` endpoints require `Authorization: Bearer <NODE_TOKEN>`.

Create body:

```json
{ "name": "mc-survival-01", "image": "itzg/minecraft-server:java21", "memoryMb": 2048, "cpus": 1.5 }
```

## Configuration

- `NODE_TOKEN`: required, at least 48 characters.
- `ALLOWED_IMAGES`: comma-separated exact image references. No wildcard support.
- `MAX_MEMORY_MB`: maximum per-container memory, default 8192.
- `MAX_CPUS`: maximum per-container CPU quota, default 4.
- `LISTEN_ADDR`: default `0.0.0.0:4080`.
- `TLS_CERT_FILE`, `TLS_KEY_FILE`: mandatory for non-loopback listen addresses.

## Important security boundary

The daemon needs access to the host Docker Engine socket. Control of that socket is effectively root-equivalent on the node. Keep the daemon on a private management network, use TLS and a unique random node token, firewall the port to panel/API addresses, and do not mount the Docker socket into the public-facing API or web containers.

The first daemon iteration deliberately does not accept arbitrary commands, environment variables, bind mounts, privileged mode, host networking, or arbitrary image names. Game-specific startup variables, ports, persistent volumes, console streaming and file access need a separately reviewed implementation.
