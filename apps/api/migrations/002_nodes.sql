CREATE TABLE nodes (
 id CHAR(36) PRIMARY KEY,name VARCHAR(64) NOT NULL,fqdn VARCHAR(255) NOT NULL,token_hash CHAR(64) NOT NULL,
 status ENUM('pending','online','offline','disabled') NOT NULL DEFAULT 'pending',daemon_version VARCHAR(64) NULL,docker_version VARCHAR(64) NULL,
 cpu_cores INT UNSIGNED NULL,memory_total_mb BIGINT UNSIGNED NULL,memory_free_mb BIGINT UNSIGNED NULL,containers_count INT UNSIGNED NOT NULL DEFAULT 0,
 last_seen_at TIMESTAMP NULL,created_by CHAR(36) NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,UNIQUE KEY nodes_fqdn_unique(fqdn),KEY nodes_status_last_seen_idx(status,last_seen_at),
 CONSTRAINT nodes_created_by_fk FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
