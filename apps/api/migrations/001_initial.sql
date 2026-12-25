CREATE TABLE users (
 id CHAR(36) PRIMARY KEY,email VARCHAR(254) NOT NULL,display_name VARCHAR(80) NOT NULL,password_hash VARCHAR(255) NOT NULL,
 role ENUM('admin','user') NOT NULL DEFAULT 'user',status ENUM('active','suspended') NOT NULL DEFAULT 'active',token_version INT UNSIGNED NOT NULL DEFAULT 0,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 UNIQUE KEY users_email_unique(email),KEY users_created_at_idx(created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE audit_logs (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,actor_user_id CHAR(36) NULL,action VARCHAR(100) NOT NULL,target_type VARCHAR(64) NULL,target_id VARCHAR(128) NULL,
 ip_address VARCHAR(45) NULL,metadata JSON NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT audit_logs_actor_fk FOREIGN KEY(actor_user_id) REFERENCES users(id) ON DELETE SET NULL,KEY audit_logs_created_at_idx(created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
