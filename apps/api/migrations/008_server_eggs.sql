ALTER TABLE servers ADD COLUMN egg_id CHAR(36) NULL;
ALTER TABLE servers ADD KEY servers_egg_idx(egg_id);
ALTER TABLE servers ADD CONSTRAINT servers_egg_fk FOREIGN KEY(egg_id) REFERENCES pterodactyl_eggs(id) ON DELETE SET NULL;
