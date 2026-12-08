// The slice of Cloudflare D1's API the collector uses. Declared here rather than pulling in
// @cloudflare/workers-types, so the worker type-checks with the rest of Jetto and tests can pass an
// in-memory SQLite stand-in (tests/support/d1.ts).

export interface D1Result<T> {
  readonly results: T[];
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<unknown>;
}

export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}
