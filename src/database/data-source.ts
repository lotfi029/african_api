import 'reflect-metadata';
// The CLI (unlike the Nest app, which loads it via @nestjs/config) does not
// read .env on its own.
import 'dotenv/config';
import mysql from 'mysql2/promise';
import { DataSource } from 'typeorm';
import { loadEnv } from '../config/env.js';
import { entities } from './entities/index.js';
import { poolOptions } from './pool-options.js';

/**
 * Plain TypeORM DataSource for the CLI only — `schema:check` (P4) is the one
 * thing the CLI is used for. Migrations are hand-written SQL run by
 * scripts/migrate.mjs (decision D-02); this DataSource never runs
 * `synchronize` and TypeORM's own migration generator is not used.
 */
const env = loadEnv();

// Same string as database.module.ts, the single source of truth for it —
// see the comment there for why it is the full collation name.
const CHARSET = 'utf8mb4_unicode_ci';

/**
 * `type` is picked from the server rather than hardcoded, and only here. The
 * schema reader normalises MariaDB's information_schema only when told it is
 * talking to MariaDB: COLUMN_DEFAULT arrives as the string 'NULL' there,
 * JSON columns are LONGTEXT + CHECK(json_valid), and so on. As 'mysql' it
 * reports every nullable column, JSON column and foreign key as drifted
 * (252 statements on a fresh MariaDB 11.8, doc 43 T1). The Nest app stays on
 * 'mysql': synchronize is off, so it never reads the schema back at all.
 *
 * The CLI awaits a Promise<DataSource> export, which is what makes a probe
 * before construction possible without a top-level await.
 */
async function detectType(): Promise<'mysql' | 'mariadb'> {
  const connection = await mysql.createConnection({
    ...env.DATABASE_URL,
    charset: CHARSET,
  });
  try {
    const [rows] = await connection.query<mysql.RowDataPacket[]>('SELECT VERSION() AS version');
    return /mariadb/i.test(String(rows[0].version)) ? 'mariadb' : 'mysql';
  } finally {
    await connection.end();
  }
}

/**
 * The one MariaDB difference 'mariadb' does not cover: a foreign key rule the
 * DDL never spelled out (every ON UPDATE, and some ON DELETE, in
 * 001_schema.sql) reads back as RESTRICT on MariaDB and NO ACTION on MySQL,
 * and TypeORM's own default is NO ACTION — so without this every such key is
 * reported as drifted on MariaDB (64 statements, doc 43 T1). InnoDB treats
 * the two as the same rule on both engines, and no single entity value would
 * match both servers. Only NO ACTION is mapped; a real rule change (CASCADE,
 * SET NULL) still shows up.
 */
class MariaDbDataSource extends DataSource {
  protected override async buildMetadatas(): Promise<void> {
    await super.buildMetadatas();
    for (const metadata of this.entityMetadatas) {
      for (const foreignKey of metadata.foreignKeys) {
        if (foreignKey.onDelete === 'NO ACTION') foreignKey.onDelete = 'RESTRICT';
        if (foreignKey.onUpdate === 'NO ACTION') foreignKey.onUpdate = 'RESTRICT';
      }
    }
  }
}

export const AppDataSource: Promise<DataSource> = detectType().then(
  (type) =>
    new (type === 'mariadb' ? MariaDbDataSource : DataSource)({
      type,
      host: env.DATABASE_URL.host,
      port: env.DATABASE_URL.port,
      username: env.DATABASE_URL.user,
      password: env.DATABASE_URL.password,
      database: env.DATABASE_URL.database,
      charset: CHARSET,
      synchronize: false,
      entities,
      ...poolOptions(env),
    }),
);
