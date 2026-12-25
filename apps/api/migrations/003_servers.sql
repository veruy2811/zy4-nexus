ALTER TABLE nodes ADD COLUMN token_ciphertext TEXT;
CREATE TABLE servers (
  id UUID PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  node_id UUID NOT NULL REFERENCES nodes(id) ON DELETE RESTRICT,
  identifier TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  image TEXT NOT NULL,
  memory_mb INTEGER NOT NULL CHECK (memory_mb >= 256),
  cpu_limit NUMERIC(6,2) NOT NULL CHECK (cpu_limit >= 0.25),
  container_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','starting','running','stopping','stopped','error','suspended')),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX servers_owner_created_idx ON servers(owner_id, created_at DESC);
CREATE INDEX servers_node_status_idx ON servers(node_id, status);
