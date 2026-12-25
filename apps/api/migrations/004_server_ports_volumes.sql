ALTER TABLE servers ADD COLUMN volume_name VARCHAR(64) NULL;
CREATE TABLE server_allocations (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,server_id CHAR(36) NOT NULL,node_id CHAR(36) NOT NULL,host_port INT UNSIGNED NOT NULL,container_port INT UNSIGNED NOT NULL,
 protocol ENUM('tcp','udp') NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY server_allocations_node_host_unique(node_id,host_port,protocol),UNIQUE KEY server_allocations_server_container_unique(server_id,container_port,protocol),
 KEY server_allocations_server_idx(server_id),CONSTRAINT server_allocations_server_fk FOREIGN KEY(server_id) REFERENCES servers(id) ON DELETE CASCADE,
 CONSTRAINT server_allocations_node_fk FOREIGN KEY(node_id) REFERENCES nodes(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
