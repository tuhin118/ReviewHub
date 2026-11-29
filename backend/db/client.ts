import { ConflictError, ServiceUnavailableError } from '../lib/errors';

export type SqlParam = string | number | null;

export type DbErrorCategory =
  | 'unique_constraint'
  | 'foreign_key_constraint'
  | 'schema_or_sql_error'
  | 'd1_unavailable'
  | 'unexpected_db_error';

export class DatabaseInternalError extends Error {
  readonly category: DbErrorCategory;

  constructor(category: DbErrorCategory, message = 'Database operation failed') {
    super(message);
    this.name = 'DatabaseError';
    this.category = category;
  }
}

function getRawErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function classifyDbError(error: unknown): DbErrorCategory {
  const message = getRawErrorMessage(error);

  if (/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY/i.test(message)) {
    return 'unique_constraint';
  }
  if (/FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(message)) {
    return 'foreign_key_constraint';
  }
  if (
    /NOT NULL constraint failed|CHECK constraint failed|SQLITE_CONSTRAINT_NOTNULL|SQLITE_CONSTRAINT_CHECK|no such table|no such column|SQLITE_ERROR|syntax error/i.test(
      message,
    )
  ) {
    return 'schema_or_sql_error';
  }
  if (
    /D1_ERROR|D1_TIMEOUT|SQLITE_BUSY|SQLITE_IOERR|SQLITE_FULL|temporarily unavailable|timed out|timeout|network|overload|quota/i.test(
      message,
    )
  ) {
    return 'd1_unavailable';
  }
  return 'unexpected_db_error';
}

function logSafeDbError(operation: string, errorCategory: DbErrorCategory): void {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'D1_OPERATION_FAILED',
      operation,
      errorCategory,
    }),
  );
}

export class D1Client {
  private readonly db: D1Database;

  constructor(db: D1Database | undefined) {
    if (!db) {
      logSafeDbError('constructor', 'd1_unavailable');
      throw new ServiceUnavailableError('D1 database binding is not configured');
    }
    this.db = db;
  }

  prepare(sql: string, params: readonly SqlParam[] = []): D1PreparedStatement {
    return this.db.prepare(sql).bind(...params);
  }

  private mapDatabaseError(operation: string, error: unknown): Error {
    const category = classifyDbError(error);

    if (category === 'unique_constraint') {
      return new ConflictError('A conflicting record already exists');
    }

    logSafeDbError(operation, category);

    if (category === 'd1_unavailable') {
      return new ServiceUnavailableError('Database service temporarily unavailable');
    }

    return new DatabaseInternalError(category);
  }

  async queryFirst<T>(sql: string, params: readonly SqlParam[] = []): Promise<T | null> {
    try {
      const statement = this.prepare(sql, params);
      const result = await statement.first<T>();
      return result ?? null;
    } catch (error) {
      throw this.mapDatabaseError('queryFirst', error);
    }
  }

  async queryAll<T>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
    try {
      const statement = this.prepare(sql, params);
      const result = await statement.all<T>();
      return result.results ?? [];
    } catch (error) {
      throw this.mapDatabaseError('queryAll', error);
    }
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<D1Result> {
    try {
      const statement = this.prepare(sql, params);
      return await statement.run();
    } catch (error) {
      throw this.mapDatabaseError('execute', error);
    }
  }

  async batch(statements: readonly D1PreparedStatement[]): Promise<D1Result[]> {
    try {
      return await this.db.batch([...statements]);
    } catch (error) {
      throw this.mapDatabaseError('batch', error);
    }
  }

  async healthCheck(): Promise<boolean> {
    const row = await this.queryFirst<{ ok: number }>('SELECT 1 AS ok');
    return row?.ok === 1;
  }
}

export function createDbClient(db: D1Database | undefined): D1Client {
  return new D1Client(db);
}
