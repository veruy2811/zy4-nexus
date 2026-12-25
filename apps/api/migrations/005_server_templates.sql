CREATE TABLE server_templates (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL,
  environment_schema JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(environment_schema) = 'array'),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE servers ADD COLUMN template_id UUID REFERENCES server_templates(id) ON DELETE SET NULL;
CREATE INDEX server_templates_enabled_idx ON server_templates(enabled, name);
