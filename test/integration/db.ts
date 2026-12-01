import 'dotenv/config';
import mysql from 'mysql2/promise';
import type { Config } from '../../src/config.js';
import { runMigrations } from '../../src/db/migrate.js';
import { createPool, type Db } from '../../src/db/pool.js';

/**
 * Base de datos de los tests de integración: la MariaDB de `docker compose`, pero en una BD
 * aparte (`ecolife_sync_test`) que se borra y se crea de nuevo en cada archivo. No toca
 * los datos de desarrollo. Usa root porque necesita CREATE/DROP DATABASE; la contraseña es
 * la del docker-compose local, no un secreto.
 */
export const TEST_DB = 'ecolife_sync_test';

const host = process.env.DB_HOST ?? '127.0.0.1';
const port = Number(process.env.DB_PORT ?? 3306);
const rootPassword = process.env.TEST_DB_ROOT_PASSWORD ?? 'root';

export const testConfig = {
  DB_HOST: host,
  DB_PORT: port,
  DB_USER: 'root',
  DB_PASSWORD: rootPassword,
  DB_NAME: TEST_DB,
} as Config;

const silent = { info: () => {} };

/** Borra y crea la BD de test y aplica las migraciones. */
export async function resetTestDb(): Promise<void> {
  const root = await mysql.createConnection({ host, port, user: 'root', password: rootPassword });
  try {
    await root.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
    await root.query(
      `CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
  } finally {
    await root.end();
  }
  await runMigrations(testConfig, silent);
}

/**
 * Pool como el de la app. Con `sessionTimeZone` cada conexión arranca en esa zona horaria,
 * para simular un MySQL de hosting que no está en UTC.
 */
export function testPool(sessionTimeZone?: string): Db {
  const pool = createPool(testConfig);
  if (sessionTimeZone) {
    pool.pool.on('connection', (conn) => {
      conn.query(`SET time_zone = '${sessionTimeZone}'`);
    });
  }
  return pool;
}

export async function truncateAll(db: Db): Promise<void> {
  for (const t of ['sync_jobs', 'id_map', 'sync_log', 'sync_state']) {
    await db.query(`TRUNCATE TABLE ${t}`);
  }
}

export { silent };
