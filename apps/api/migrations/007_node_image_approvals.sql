CREATE TABLE node_image_approvals (
 id CHAR(36) PRIMARY KEY,
 node_id CHAR(36) NOT NULL,
 image VARCHAR(190) NOT NULL,
 approved_by CHAR(36) NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY node_image_approvals_node_image_unique(node_id,image),
 KEY node_image_approvals_node_idx(node_id,created_at),
 CONSTRAINT node_image_approvals_node_fk FOREIGN KEY(node_id) REFERENCES nodes(id) ON DELETE CASCADE,
 CONSTRAINT node_image_approvals_admin_fk FOREIGN KEY(approved_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
