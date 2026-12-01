import mysql, { type Pool } from 'mysql2/promise';
import type { Config } from '../config.js';

export type Db = Pool;

export function createPool(config: Config): Db {
  const pool = mysql.createPool({
    host: config.DB_HOST,
    port: config.DB_PORT,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    database: config.DB_NAME,
    // Hosting compartido: pocas conexiones.
    connectionLimit: 5,
    waitForConnections: true,
    // Fechas en UTC para que run_after / locked_until sean coherentes.
    timezone: 'Z',
    dateStrings: false,
    charset: 'utf8mb4',
  });
  // `timezone: 'Z'` solo afecta a la conversión de Date en mysql2; la sesión de MySQL sigue en la
  // zona del servidor. Sin esto, DEFAULT CURRENT_TIMESTAMP (created_at, updated_at) se guarda en
  // hora local mientras la cola compara con UTC_TIMESTAMP().
  pool.pool.on('connection', (conn) => {
    conn.query("SET time_zone = '+00:00'");
  });
  return pool;
}

export async function pingDb(db: Db): Promise<boolean> {
  try {
    await db.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
