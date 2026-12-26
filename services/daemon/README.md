# ZY4 Nexus Node Daemon

The node daemon is the only component intended to invoke Docker operations. The panel API must communicate with it over authenticated HTTPS; never expose the Docker socket to the panel API.

## Install and update

Run the interactive node installer as root:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/veruy2811/zy4-nexus/main/scripts/install-node.sh)
```

It builds the daemon, writes `/etc/zy4-nexus/node.env` with mode `0600`, and installs a systemd service. Use `scripts/update-node.sh` to rebuild and restart the daemon while preserving the environment file. The node token is shown only once by the panel; store it securely. Node ID and the panel heartbeat URL are required so the panel can mark the node online.

## Current endpoints

- `GET /health`: checks Docker Engine availability. No bearer token required.
- `GET /v1/containers`: list only containers labeled as ZY4-managed.
- `POST /v1/containers`: create a container from an exact image allowlist entry; optional Egg installation scripts run first in a short-lived isolated helper container mounted only to the managed server volume.
- `POST /v1/containers/{name}/start`
- `POST /v1/containers/{name}/stop`
- `POST /v1/containers/{name}/restart`
- `DELETE /v1/containers/{name}`
- `DELETE /v1/volumes/{name}` — delete only ZY4-labeled volumes with the `zy4-data-` prefix

All `/v1/*` endpoints require `Authorization: Bearer <NODE_TOKEN>`.

## Node heartbeat

When both `CONTROL_PLANE_URL` and `NODE_ID` are configured, the daemon sends an authenticated heartbeat immediately and every 30 seconds:

- daemon and Docker version
- host CPU core count
- host total and available memory (Linux `/proc/meminfo`)
- count of ZY4-managed containers

The heartbeat target should be `https://panel.example.com/api/v1/node/heartbeat`. TLS certificate validation uses Go's normal system trust store; do not disable it.

For a node behind Nginx, bind the daemon to `127.0.0.1:4080` and terminate TLS at Nginx. Restrict access to the panel/API host and allow long-running installer requests:

```nginx
server {
    listen 443 ssl;
    server_name node.example.com;

    location / {
        allow PANEL_API_PUBLIC_IP;
        deny all;
        proxy_pass http://127.0.0.1:4080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 1300s;
        proxy_send_timeout 1300s;
    }
}
```

Set the node FQDN in the panel to `https://node.example.com/`. Replace `PANEL_API_PUBLIC_IP` with the actual public egress IP used by the panel API.

## Configuration

- `NODE_TOKEN`: required, at least 48 characters. The panel generates a 64-character token and shows it once.
- `NODE_ID`: optional UUID returned by the panel's node enrollment endpoint; required with `CONTROL_PLANE_URL`.
- `CONTROL_PLANE_URL`: optional HTTPS heartbeat endpoint; required with `NODE_ID`.
- `ALLOWED_IMAGES`: comma-separated exact runtime and installer image references. No wildcard support. Every image must also be approved for this node in the panel.
- `ALLOWED_ENV_KEYS`: comma-separated uppercase Egg/template environment keys. Egg variables not listed here are rejected.
- `MAX_MEMORY_MB`: maximum per-container memory, default 8192.
- `MAX_CPUS`: maximum per-container CPU quota, default 4.
- `LISTEN_ADDR`: default `0.0.0.0:4080`.
- `TLS_CERT_FILE`, `TLS_KEY_FILE`: mandatory for non-loopback listen addresses.

## Important security boundary

The daemon needs access to the host Docker Engine socket. Control of that socket is effectively root-equivalent on the node. Keep the daemon on a private management network, use TLS and a unique random node token, firewall the port to panel/API addresses, and do not mount the Docker socket into the public-facing API or web containers.

Container creation accepts one JSON request up to 128 KiB; environment values are limited to 1,024 bytes each, 64 keys, and the explicit `ALLOWED_ENV_KEYS` allowlist. Containers run with Docker's bridge network, all Linux capabilities dropped, `no-new-privileges`, an init process, a 256-process limit, and configured CPU/memory limits. Only a Docker named volume is mounted at `/home/container`; arbitrary host bind mounts and the Docker socket are not accepted. Creation also supports validated TCP/UDP host-port mappings. Volumes are labeled as ZY4-managed and survive container stop/start. Deleting a server removes its managed volume and permanently deletes its data. Egg installation scripts are accepted only as part of an authenticated server-create request, use an exact allowlisted installer image, run in a disposable container with CPU/memory/process limits, all capabilities dropped except narrowly scoped `CHOWN`, no-new-privileges and bridge networking, and mount only the managed server volume at `/mnt/server`. The daemon does not expose an arbitrary command endpoint or accept host bind mounts, privileged mode, host networking, or arbitrary image names. The console endpoint streams logs only; it does not provide command input or an interactive shell. Disconnecting the HTTP request stops the Docker log process. Startup variables are now supported only when their keys are explicitly listed in `ALLOWED_ENV_KEYS`; arbitrary commands remain unsupported. Pterodactyl Egg startup commands and installation scripts are supported for approved Linux images; installation scripts are limited to 48 KiB and run for at most 20 minutes. Shell and image compatibility still requires real-image testing. Console streaming and file access are not implemented.
