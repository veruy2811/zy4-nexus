ALTER TABLE nodes ADD COLUMN token_ciphertext TEXT NULL;
CREATE TABLE servers (
 id CHAR(36) PRIMARY KEY,owner_id CHAR(36) NOT NULL,node_id CHAR(36) NOT NULL,identifier VARCHAR(32) NOT NULL,name VARCHAR(64) NOT NULL,image VARCHAR(160) NOT NULL,
 memory_mb INT UNSIGNED NOT NULL,cpu_limit DECIMAL(6,2) NOT NULL,container_id VARCHAR(128) NULL,
 status ENUM('pending','starting','running','stopping','stopped','error','suspended') NOT NULL DEFAULT 'pending',last_error VARCHAR(500) NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 UNIQUE KEY servers_identifier_unique(identifier),KEY servers_owner_created_idx(owner_id,created_at),KEY servers_node_status_idx(node_id,status),
 CONSTRAINT servers_owner_fk FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE,CONSTRAINT servers_node_fk FOREIGN KEY(node_id) REFERENCES nodes(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
