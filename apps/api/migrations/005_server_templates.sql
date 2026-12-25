CREATE TABLE server_templates (
 id CHAR(36) PRIMARY KEY,name VARCHAR(64) NOT NULL,description VARCHAR(500) NOT NULL DEFAULT '',image VARCHAR(160) NOT NULL,environment_schema JSON NOT NULL,
 enabled BOOLEAN NOT NULL DEFAULT TRUE,created_by CHAR(36) NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,UNIQUE KEY server_templates_name_unique(name),KEY server_templates_enabled_idx(enabled,name),
 CONSTRAINT server_templates_created_by_fk FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
ALTER TABLE servers ADD COLUMN template_id CHAR(36) NULL;
ALTER TABLE servers ADD CONSTRAINT servers_template_fk FOREIGN KEY(template_id) REFERENCES server_templates(id) ON DELETE SET NULL;
