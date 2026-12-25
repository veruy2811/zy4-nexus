CREATE TABLE nodes (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  fqdn TEXT NOT NULL,
  token_hash TEXT NOT NULL CHECK (token_hash ~ '^[a-f0-9]{64}
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'online', 'offline', 'disabled')),
  daemon_version TEXT,
  docker_version TEXT,
  cpu_cores INTEGER,
  memory_total_mb BIGINT,
  memory_free_mb BIGINT,
  containers_count INTEGER NOT NULL DEFAULT 0,
  last_seen_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX nodes_fqdn_unique ON nodes (LOWER(fqdn));
CREATE INDEX nodes_status_last_seen_idx ON nodes (status, last_seen_at DESC);
),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'online', 'offline', 'disabled')),
  daemon_version TEXT,
  docker_version TEXT,
  cpu_cores INTEGER,
  memory_total_mb BIGINT,
  memory_free_mb BIGINT,
  containers_count INTEGER NOT NULL DEFAULT 0,
  last_seen_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX nodes_fqdn_unique ON nodes (LOWER(fqdn));
CREATE INDEX nodes_status_last_seen_idx ON nodes (status, last_seen_at DESC);
