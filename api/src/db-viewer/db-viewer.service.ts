import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync } from 'node:fs';
import { Pool } from 'pg';
import { PrismaService } from '../prisma/prisma.service';

const DB_SOURCES = [
  { id: 'portal', name: 'Portal Auth', envKey: 'DATABASE_URL' },
  { id: 'gold', name: 'Gold Agent', envKey: 'GOLD_DATABASE_URL' },
  { id: 'gold-v2', name: 'Gold Agent v2', envKey: 'GOLD_V2_DATABASE_URL' },
  { id: 'investment', name: 'Investment', envKey: 'INVESTMENT_DATABASE_URL' },
  { id: 'discord', name: 'Discord Bot', envKey: 'DISCORD_DATABASE_URL' },
] as const;

export type DatabaseId = (typeof DB_SOURCES)[number]['id'];

const DOCKER_DB_HOSTS: Partial<Record<DatabaseId, string>> = {
  portal: 'portal_postgres',
  gold: 'gold_agent_postgres',
  'gold-v2': 'gold_agent_v2_postgres',
  investment: 'investment_postgres',
  discord: 'discord_postgres',
};

export type DatabaseSummary = {
  id: DatabaseId;
  name: string;
  configured: boolean;
  connected: boolean;
  tableCount: number | null;
  error: string | null;
};

export type DatabaseTable = {
  schema: string;
  name: string;
  rowEstimate: number | null;
};

export type DatabaseRows = {
  schema: string;
  table: string;
  columns: string[];
  rows: Record<string, unknown>[];
  page: number;
  limit: number;
  total: number | null;
};

export type SqlClassification = 'read' | 'write' | 'destructive';

export type SqlQueryResult = {
  classification: SqlClassification;
  command: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  durationMs: number;
};

export type ExecuteSqlInput = {
  sql: string;
  acknowledged?: boolean;
  confirmToken?: string | null;
  userId: string;
};

const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 50;
const QUERY_TIMEOUT_MS = 8000;
const SQL_CONSOLE_TIMEOUT_MS = 15_000;
const MAX_SQL_CHARS = 50_000;
const MAX_RESULT_ROWS = 500;

const READ_KEYWORDS = new Set([
  'SELECT',
  'SHOW',
  'EXPLAIN',
  'VALUES',
  'TABLE',
]);

const DESTRUCTIVE_KEYWORDS = new Set([
  'DROP',
  'TRUNCATE',
  'DELETE',
  'ALTER',
]);

const WRITE_KEYWORDS = new Set([
  'INSERT',
  'UPDATE',
  'CREATE',
  'GRANT',
  'REVOKE',
  'COPY',
  'VACUUM',
  'REINDEX',
  'CLUSTER',
  'COMMENT',
  'ANALYZE',
  'REFRESH',
  'CALL',
  'DO',
  'SET',
  'RESET',
  'DISCARD',
  'LOCK',
  'NOTIFY',
  'LISTEN',
  'UNLISTEN',
  'PREPARE',
  'EXECUTE',
  'DEALLOCATE',
  'MERGE',
]);

@Injectable()
export class DbViewerService implements OnModuleDestroy {
  private readonly pools = new Map<DatabaseId, Pool>();

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleDestroy() {
    for (const pool of this.pools.values()) {
      void pool.end();
    }
  }

  private getConnectionString(id: DatabaseId): string | undefined {
    const source = DB_SOURCES.find((entry) => entry.id === id);
    if (!source) return undefined;
    const value = this.config.get<string>(source.envKey)?.trim();
    if (!value) return undefined;
    return this.normalizeConnectionString(id, value);
  }

  private runningInDocker(): boolean {
    return existsSync('/.dockerenv');
  }

  /** Portal API in Docker must reach Postgres on modmos-db by container name (:5432). */
  private normalizeConnectionString(id: DatabaseId, raw: string): string {
    if (!this.runningInDocker()) return raw;

    const host = DOCKER_DB_HOSTS[id];
    if (!host) return raw;

    // Rewrite host:port (127.0.0.1, host.docker.internal, etc.) → container:5432
    return raw.replace(/@([^/?#]+)/, `@${host}:5432`);
  }

  private getPool(id: DatabaseId): Pool | null {
    const connectionString = this.getConnectionString(id);
    if (!connectionString) return null;

    let pool = this.pools.get(id);
    if (!pool) {
      const isSsl =
        connectionString.includes('sslmode=require') ||
        connectionString.includes('neon.tech');
      pool = new Pool({
        connectionString,
        max: 3,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
        ssl: isSsl ? { rejectUnauthorized: false } : undefined,
      });
      this.pools.set(id, pool);
    }
    return pool;
  }

  private assertDatabaseId(id: string): DatabaseId {
    const match = DB_SOURCES.find((entry) => entry.id === id);
    if (!match) {
      throw new NotFoundException('Database not found');
    }
    return match.id;
  }

  private assertSafeIdentifier(value: string, label: string) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
      throw new BadRequestException(`Invalid ${label}`);
    }
  }

  private quoteIdent(value: string) {
    return `"${value.replace(/"/g, '""')}"`;
  }

  private async withReadOnlyClient<T>(
    id: DatabaseId,
    run: (client: import('pg').PoolClient) => Promise<T>,
  ): Promise<T> {
    const pool = this.getPool(id);
    if (!pool) {
      throw new NotFoundException('Database is not configured');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query(`SET LOCAL statement_timeout = ${QUERY_TIMEOUT_MS}`);
      const result = await run(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async listDatabases(): Promise<DatabaseSummary[]> {
    return Promise.all(
      DB_SOURCES.map(async (source) => {
        const configured = Boolean(this.getConnectionString(source.id));
        if (!configured) {
          return {
            id: source.id,
            name: source.name,
            configured: false,
            connected: false,
            tableCount: null,
            error: null,
          };
        }

        try {
          const tables = await this.listTables(source.id);
          return {
            id: source.id,
            name: source.name,
            configured: true,
            connected: true,
            tableCount: tables.length,
            error: null,
          };
        } catch (error) {
          return {
            id: source.id,
            name: source.name,
            configured: true,
            connected: false,
            tableCount: null,
            error:
              error instanceof Error ? error.message : 'Connection failed',
          };
        }
      }),
    );
  }

  async listTables(idRaw: string): Promise<DatabaseTable[]> {
    const id = this.assertDatabaseId(idRaw);
    return this.withReadOnlyClient(id, async (client) => {
      const result = await client.query<{
        table_schema: string;
        table_name: string;
        row_estimate: string | null;
      }>(
        `
          SELECT
            t.table_schema,
            t.table_name,
            c.reltuples::bigint::text AS row_estimate
          FROM information_schema.tables t
          LEFT JOIN pg_namespace n ON n.nspname = t.table_schema
          LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name
          WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
            AND t.table_type = 'BASE TABLE'
          ORDER BY t.table_schema, t.table_name
        `,
      );

      return result.rows.map((row) => ({
        schema: row.table_schema,
        name: row.table_name,
        rowEstimate:
          row.row_estimate != null ? Number(row.row_estimate) : null,
      }));
    });
  }

  async getTableRows(
    idRaw: string,
    schemaRaw: string,
    tableRaw: string,
    pageRaw?: string,
    limitRaw?: string,
  ): Promise<DatabaseRows> {
    const id = this.assertDatabaseId(idRaw);
    this.assertSafeIdentifier(schemaRaw, 'schema');
    this.assertSafeIdentifier(tableRaw, 'table');

    const page = Math.max(1, Number.parseInt(pageRaw ?? '1', 10) || 1);
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, Number.parseInt(limitRaw ?? String(DEFAULT_LIMIT), 10) || DEFAULT_LIMIT),
    );
    const offset = (page - 1) * limit;
    const qualified = `${this.quoteIdent(schemaRaw)}.${this.quoteIdent(tableRaw)}`;

    return this.withReadOnlyClient(id, async (client) => {
      const exists = await client.query<{ ok: number }>(
        `
          SELECT 1 AS ok
          FROM information_schema.tables
          WHERE table_schema = $1
            AND table_name = $2
            AND table_type = 'BASE TABLE'
          LIMIT 1
        `,
        [schemaRaw, tableRaw],
      );
      if (exists.rowCount === 0) {
        throw new NotFoundException('Table not found');
      }

      const countResult = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM ${qualified}`,
      );
      const total = Number.parseInt(countResult.rows[0]?.count ?? '0', 10);

      const data = await client.query(
        `SELECT * FROM ${qualified} LIMIT $1 OFFSET $2`,
        [limit, offset],
      );

      return {
        schema: schemaRaw,
        table: tableRaw,
        columns: data.fields.map((field) => field.name),
        rows: data.rows.map((row) => this.serializeRow(row)),
        page,
        limit,
        total: Number.isFinite(total) ? total : null,
      };
    });
  }

  private serializeRow(row: Record<string, unknown>) {
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      next[key] = this.serializeValue(value);
    }
    return next;
  }

  private serializeValue(value: unknown): unknown {
    if (value == null) return value;
    if (value instanceof Date) return value.toISOString();
    if (Buffer.isBuffer(value)) return `[binary ${value.length} bytes]`;
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'object') {
      if (Array.isArray(value)) {
        return value.map((item) => this.serializeValue(item));
      }
      return JSON.parse(JSON.stringify(value, (_, nested) => {
        if (typeof nested === 'bigint') return nested.toString();
        if (nested instanceof Date) return nested.toISOString();
        if (Buffer.isBuffer(nested)) return `[binary ${nested.length} bytes]`;
        return nested;
      }));
    }
    return value;
  }

  private stripSqlComments(sql: string) {
    return sql
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--[^\n]*/g, ' ');
  }

  private normalizeSingleStatement(sqlRaw: string): string {
    if (typeof sqlRaw !== 'string') {
      throw new BadRequestException('SQL is required');
    }
    const trimmed = sqlRaw.trim();
    if (!trimmed) {
      throw new BadRequestException('SQL is required');
    }
    if (trimmed.length > MAX_SQL_CHARS) {
      throw new BadRequestException(`SQL exceeds ${MAX_SQL_CHARS} characters`);
    }

    const withoutComments = this.stripSqlComments(trimmed).trim();
    if (!withoutComments) {
      throw new BadRequestException('SQL is required');
    }

    const withoutTrailingSemi = withoutComments.replace(/;+\s*$/, '');
    if (withoutTrailingSemi.includes(';')) {
      throw new BadRequestException('Only one SQL statement is allowed');
    }
    return withoutTrailingSemi.trim();
  }

  classifySql(sql: string): SqlClassification {
    const normalized = this.normalizeSingleStatement(sql).replace(/^\(+/, '').trim();
    const match = normalized.match(/^([A-Za-z]+)/);
    const first = match?.[1]?.toUpperCase();
    if (!first) {
      throw new BadRequestException('Unable to classify SQL');
    }

    if (first === 'WITH') {
      if (/\b(DROP|TRUNCATE|DELETE|ALTER)\b/i.test(normalized)) {
        return 'destructive';
      }
      if (
        /\b(INSERT|UPDATE|CREATE|GRANT|REVOKE|COPY|VACUUM|MERGE)\b/i.test(
          normalized,
        )
      ) {
        return 'write';
      }
      return 'read';
    }

    if (READ_KEYWORDS.has(first)) return 'read';
    if (DESTRUCTIVE_KEYWORDS.has(first)) return 'destructive';
    if (first === 'VACUUM' && /\bFULL\b/i.test(normalized)) {
      return 'destructive';
    }
    if (WRITE_KEYWORDS.has(first)) return 'write';
    return 'destructive';
  }

  private assertConfirmations(
    id: DatabaseId,
    classification: SqlClassification,
    input: Pick<ExecuteSqlInput, 'acknowledged' | 'confirmToken'>,
  ) {
    if (classification === 'read') return;

    if (classification === 'write') {
      if (!input.acknowledged) {
        throw new BadRequestException(
          'Non-SELECT statements require acknowledged=true',
        );
      }
      return;
    }

    const token = input.confirmToken?.trim() ?? '';
    if (token !== 'CONFIRM' && token !== id) {
      throw new BadRequestException(
        `Destructive SQL requires confirmToken "CONFIRM" or "${id}"`,
      );
    }
  }

  private async withWritableClient<T>(
    id: DatabaseId,
    run: (client: import('pg').PoolClient) => Promise<T>,
  ): Promise<T> {
    const pool = this.getPool(id);
    if (!pool) {
      throw new NotFoundException('Database is not configured');
    }

    const client = await pool.connect();
    try {
      await client.query(`SET statement_timeout = ${SQL_CONSOLE_TIMEOUT_MS}`);
      return await run(client);
    } finally {
      await client.query('RESET statement_timeout').catch(() => undefined);
      client.release();
    }
  }

  private async writeAuditLog(entry: {
    userId: string;
    databaseId: string;
    sql: string;
    classification: SqlClassification;
    success: boolean;
    errorMessage?: string | null;
    rowCount?: number | null;
    durationMs: number;
  }) {
    try {
      await this.prisma.sqlQueryLog.create({
        data: {
          userId: entry.userId,
          databaseId: entry.databaseId,
          sql: entry.sql,
          classification: entry.classification,
          success: entry.success,
          errorMessage: entry.errorMessage ?? null,
          rowCount: entry.rowCount ?? null,
          durationMs: entry.durationMs,
        },
      });
    } catch {
      // Audit failure must not hide the original SQL result/error.
    }
  }

  async executeQuery(
    idRaw: string,
    input: ExecuteSqlInput,
  ): Promise<SqlQueryResult> {
    const id = this.assertDatabaseId(idRaw);
    const sql = this.normalizeSingleStatement(input.sql);
    const classification = this.classifySql(sql);
    this.assertConfirmations(id, classification, input);

    const started = Date.now();
    try {
      const result = await this.withWritableClient(id, async (client) => {
        const queryResult = await client.query(sql);
        const command = queryResult.command || classification.toUpperCase();
        const hasRows = Array.isArray(queryResult.rows) && queryResult.fields?.length;

        if (hasRows) {
          const truncated = queryResult.rows.length > MAX_RESULT_ROWS;
          const sliced = truncated
            ? queryResult.rows.slice(0, MAX_RESULT_ROWS)
            : queryResult.rows;
          return {
            classification,
            command,
            columns: queryResult.fields.map((field) => field.name),
            rows: sliced.map((row) =>
              this.serializeRow(row as Record<string, unknown>),
            ),
            rowCount: queryResult.rowCount ?? sliced.length,
            truncated,
            durationMs: 0,
          } satisfies SqlQueryResult;
        }

        return {
          classification,
          command,
          columns: [],
          rows: [],
          rowCount: queryResult.rowCount ?? 0,
          truncated: false,
          durationMs: 0,
        } satisfies SqlQueryResult;
      });

      const durationMs = Date.now() - started;
      const payload = { ...result, durationMs };
      await this.writeAuditLog({
        userId: input.userId,
        databaseId: id,
        sql,
        classification,
        success: true,
        rowCount: payload.rowCount,
        durationMs,
      });
      return payload;
    } catch (error) {
      const durationMs = Date.now() - started;
      const message =
        error instanceof Error ? error.message : 'Query execution failed';
      await this.writeAuditLog({
        userId: input.userId,
        databaseId: id,
        sql,
        classification,
        success: false,
        errorMessage: message.slice(0, 2000),
        durationMs,
      });
      if (
        error instanceof BadRequestException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      throw new BadRequestException(message);
    }
  }
}
