import { ConflictError, ServiceUnavailableError } from '../lib/errors';

export type SqlParam = string | number | null;

export type DbErrorCategory =
  | 'unique_constraint'
  | 'foreign_key_constraint'
  | 'schema_or_sql_error'
  | 'query_resource_limit'
  | 'config_or_provisioning_error'
  | 'd1_quota_or_storage_exhausted'
  | 'd1_storage_timeout'
  | 'd1_transient_unavailable'
  | 'unexpected_db_error';

export class DatabaseInternalError extends Error {
  readonly category: DbErrorCategory;
  readonly retryable: boolean;

  constructor(
    category: DbErrorCategory,
    message = 'Database operation failed',
    retryable = false,
  ) {
    super(message);
    this.name = 'DatabaseError';
    this.category = category;
    this.retryable = retryable;
  }
}

export class D1ServiceUnavailableError extends ServiceUnavailableError {
  readonly category: DbErrorCategory;
  readonly retryable: boolean;

  constructor(
    category: DbErrorCategory,
    message = 'Database service temporarily unavailable',
    retryable = false,
  ) {
    super(message);
    this.category = category;
    this.retryable = retryable;
  }
}

function extractCauseText(cause: unknown, depth = 0): string {
  if (depth > 2 || cause === null || cause === undefined) {
    return '';
  }
  if (cause instanceof Error) {
    const nested = extractCauseText((cause as { cause?: unknown }).cause, depth + 1);
    return nested ? `${cause.message} ${nested}` : cause.message;
  }
  if (typeof cause === 'string') {
    return cause;
  }
  return '';
}

function getRawErrorText(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const causeText = extractCauseText((error as { cause?: unknown }).cause);
  return causeText ? `${error.message} ${causeText}` : error.message;
}

/**
 * Advisory heuristic only for caller retry hints on read queries.
 * Does NOT constitute SQL safety, isolation, or idempotency verification.
 */
function hasAdvisoryReadOnlyRetryHint(sql: string): boolean {
  return (
    /^\s*(?:SELECT|WITH)\b/i.test(sql) &&
    !/\b(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP)\b/i.test(sql)
  );
}

function classifyDbError(error: unknown): {
  category: DbErrorCategory;
  retryableHint: boolean;
} {
  const text = getRawErrorText(error);

  // 1. Unique / Primary Key violations -> 409 ConflictError
  if (/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY/i.test(text)) {
    return { category: 'unique_constraint', retryableHint: false };
  }

  // 2. Foreign Key violations -> 500 internal error unless mapped by a context-aware caller
  if (/FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(text)) {
    return { category: 'foreign_key_constraint', retryableHint: false };
  }

  // 3. Query resource limits & max response size -> 500, non-retryable
  // Kept separate from and checked before transient queue overload ("D1 DB is overloaded... 10 second window")
  if (
    /exceeded the maximum response size limit|isolate exceeded its memory limit|exceeded its CPU time limit|Too many resources consumed within a 10 second window/i.test(
      text,
    )
  ) {
    return { category: 'query_resource_limit', retryableHint: false };
  }

  // 4. Provisioning / binding / database-not-found errors (7404, 7406) -> 500, non-retryable
  if (
    /Database not found|maximum number of databases|(?:D1|code|error)[\s:=]+7404\b|\b7404\b[\s:-]*(?:database|not found)|(?:D1|code|error)[\s:=]+7406\b|\b7406\b[\s:-]*(?:limit|database)/i.test(
      text,
    )
  ) {
    return { category: 'config_or_provisioning_error', retryableHint: false };
  }

  // 5. Daily quota & storage capacity exhaustion (incl. SQLITE_FULL) -> 503, non-retryable
  if (
    /exceeded D1's free tier daily row read limit|exceeded D1's free tier daily row write limit|reached its daily D1 Free tier row read limit|reached its daily D1 Free tier row write limit|exceeded D1's maximum account storage limit|Exceeded maximum DB size|SQLITE_FULL/i.test(
      text,
    )
  ) {
    return { category: 'd1_quota_or_storage_exhausted', retryableHint: false };
  }

  // 6. Storage operation timeout -> 503, non-retryable
  if (/D1 DB storage operation exceeded timeout/i.test(text)) {
    return { category: 'd1_storage_timeout', retryableHint: false };
  }

  // 7. Explicit transient network, code/storage reset, queue overload (7429), or lock contention -> 503
  // Checked before D1_EXEC_ERROR / generic SQLITE_ERROR so wrapped transient errors are not misclassified
  if (
    /Network connection lost|Replica disconnected from primary|Cannot resolve D1 DB|D1 DB reset because its code was updated|Internal error while starting up D1 DB storage|Internal error in D1 DB storage|D1 DB is overloaded|Requests queued for too long|Too many requests queued|DB overloaded|(?:D1|code|error)[\s:=]+7429\b|\b7429\b[\s:-]*(?:DB overloaded|overload)|SQLITE_BUSY|SQLITE_LOCKED/i.test(
      text,
    )
  ) {
    return { category: 'd1_transient_unavailable', retryableHint: true };
  }

  // 8. SQL, schema, type, file-open, IO, or non-unique constraint errors -> 500, non-retryable
  if (
    /D1_EXEC_ERROR|D1_TYPE_ERROR|D1_COLUMN_NOTFOUND|No SQL statements detected|NOT NULL constraint failed|CHECK constraint failed|SQLITE_CONSTRAINT_NOTNULL|SQLITE_CONSTRAINT_CHECK|SQLITE_CONSTRAINT|no such table|no such column|has no column|ambiguous column|datatype mismatch|too many SQL variables|string or blob too big|cannot start a transaction|cannot rollback|incomplete input|syntax error|SQLITE_ERROR|SQLITE_MISMATCH|SQLITE_RANGE|SQLITE_TOOBIG|SQLITE_SCHEMA|SQLITE_MISUSE|SQLITE_ABORT|SQLITE_AUTH|SQLITE_CANTOPEN|SQLITE_CORRUPT|SQLITE_NOTADB|SQLITE_IOERR/i.test(
      text,
    )
  ) {
    return { category: 'schema_or_sql_error', retryableHint: false };
  }

  // 9. Generic D1_ERROR, 7500 without explicit transient signal, or unknown failures -> 500 internal error
  return { category: 'unexpected_db_error', retryableHint: false };
}

function logSafeDbError(
  operation: string,
  errorCategory: DbErrorCategory,
  retryable: boolean,
): void {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'D1_OPERATION_FAILED',
      operation,
      errorCategory,
      retryable,
    }),
  );
}

export class D1Client {
  private readonly db: D1Database;

  constructor(db: D1Database | undefined) {
    if (!db) {
      logSafeDbError('constructor', 'config_or_provisioning_error', false);
      throw new DatabaseInternalError(
        'config_or_provisioning_error',
        'D1 database binding is not configured',
        false,
      );
    }
    this.db = db;
  }

  prepare(sql: string, params: readonly SqlParam[] = []): D1PreparedStatement {
    return this.db.prepare(sql).bind(...params);
  }

  private mapDatabaseError(
    operation: string,
    error: unknown,
    allowAdvisoryReadRetryHint: boolean,
  ): Error {
    const { category, retryableHint } = classifyDbError(error);

    if (category === 'unique_constraint') {
      return new ConflictError('A conflicting record already exists');
    }

    // Advisory retry hint only; no automatic retry is performed here
    const retryable = allowAdvisoryReadRetryHint && retryableHint;

    logSafeDbError(operation, category, retryable);

    if (
      category === 'd1_transient_unavailable' ||
      category === 'd1_quota_or_storage_exhausted' ||
      category === 'd1_storage_timeout'
    ) {
      return new D1ServiceUnavailableError(
        category,
        'Database service temporarily unavailable',
        retryable,
      );
    }

    return new DatabaseInternalError(category, 'Database operation failed', false);
  }

  async queryFirst<T>(sql: string, params: readonly SqlParam[] = []): Promise<T | null> {
    try {
      const statement = this.prepare(sql, params);
      const result = await statement.first<T>();
      return result ?? null;
    } catch (error) {
      throw this.mapDatabaseError('queryFirst', error, hasAdvisoryReadOnlyRetryHint(sql));
    }
  }

  async queryAll<T>(sql: string, params: readonly SqlParam[] = []): Promise<T[]> {
    try {
      const statement = this.prepare(sql, params);
      const result = await statement.all<T>();
      return result.results ?? [];
    } catch (error) {
      throw this.mapDatabaseError('queryAll', error, hasAdvisoryReadOnlyRetryHint(sql));
    }
  }

  async execute(sql: string, params: readonly SqlParam[] = []): Promise<D1Result> {
    try {
      const statement = this.prepare(sql, params);
      return await statement.run();
    } catch (error) {
      throw this.mapDatabaseError('execute', error, false);
    }
  }

  async batch(statements: readonly D1PreparedStatement[]): Promise<D1Result[]> {
    try {
      return await this.db.batch([...statements]);
    } catch (error) {
      throw this.mapDatabaseError('batch', error, false);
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
