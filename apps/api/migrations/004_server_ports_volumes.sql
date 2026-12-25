ALTER TABLE servers ADD COLUMN volume_name TEXT;
CREATE TABLE server_allocations (
  id BIGSERIAL PRIMARY KEY,
  server_id UUID NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  node_id UUID NOT NULL REFERENCES nodes(id) ON DELETE RESTRICT,
  host_port INTEGER NOT NULL CHECK (host_port BETWEEN 1024 AND 65535),
  container_port INTEGER NOT NULL CHECK (container_port BETWEEN 1 AND 65535),
  protocol TEXT NOT NULL CHECK (protocol IN ('tcp','udp')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(node_id, host_port, protocol),
  UNIQUE(server_id, container_port, protocol)
);
CREATE INDEX server_allocations_server_idx ON server_allocations(server_id);
