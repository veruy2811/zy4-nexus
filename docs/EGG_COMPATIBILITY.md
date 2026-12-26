# Pterodactyl Egg compatibility

ZY4 Nexus imports the Pterodactyl Egg v2 JSON shape and preserves the original JSON for export. Importing an Egg does **not** authorize its Docker images or execute its installation script.

## Implemented

- Parse and validate Egg metadata, Docker image references, variable definitions, config and script metadata.
- Import from JSON or public GitHub blob/raw URLs.
- Export the original Egg JSON.
- Resolve Egg variable defaults and reject unknown or non-editable values.
- Validate the common Laravel-style rules: required, string, integer, numeric, boolean, min, max and in.
- Bound Egg document, config, script, variable count and value sizes.

## Not implemented yet

- Running Egg installation scripts.
- Applying Egg startup commands or stop commands to containers.
- Applying Egg config file transformations.
- Dynamic approval of Egg Docker images on individual nodes.
- User-facing Egg Manager and Egg-based server creation.

Until those runtime features are implemented and tested, imported Egg scripts remain inert metadata. Do not manually execute imported scripts on the host.

## Runtime security requirements

The runtime must execute installation steps in a short-lived isolated container with strict CPU, memory, PID, disk and time limits. It must not receive the Docker socket, privileged mode, host network, host filesystem mounts or host credentials. Network access must be explicitly controlled. The node daemon remains the only component allowed to manage Docker, and only approved exact image references may be used.

Startup placeholders must be resolved as structured arguments/environment, not concatenated into an API-side shell command. File downloads must validate HTTPS destinations and prevent access to loopback, link-local, private and cloud metadata addresses. Redirect destinations must be revalidated.

## Compatibility policy

An Egg is considered runtime-compatible only after a fixture test verifies image selection, variable validation, installation behavior, startup behavior, stop behavior and expected container lifecycle. JSON import success alone is not a runtime compatibility guarantee.
