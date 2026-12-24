// The part of `node:sqlite` that the durable store's test uses. This package
// does not load Node's types (the client runs in browsers and webviews), so
// `tsc` has none for it. Deno has the real ones.
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): unknown[];
      run(...params: unknown[]): { changes: number | bigint };
    };
  }
}
