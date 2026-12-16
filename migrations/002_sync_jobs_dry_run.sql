-- ADR-0027: estado propio para los jobs procesados en modo pruebas (SYNC_DRY_RUN=true).
-- No cuentan como hechos: un evento repetido o un reintento manual los vuelve a poner en cola.
ALTER TABLE sync_jobs
  MODIFY status ENUM('pending','running','done','failed','dead','dry_run') NOT NULL DEFAULT 'pending';
