// The inventory must describe every column of both databases. A new table or
// column fails this test until someone decides what deletion does with it.
import { assert, assertEquals } from "@std/assert";
import type { DatabaseSync } from "node:sqlite";
import { openStorage } from "../db/open.ts";
import {
  INVENTORY,
  paramsIn,
  type RuleParam,
  ruleSql,
} from "./data-inventory.ts";

const PARAMS: RuleParam[] = [
  "userId",
  "now",
  "deviceIds",
  "contactIds",
  "contactValues",
];

function columnsByTable(db: DatabaseSync): Map<string, string[]> {
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).all() as { name: string }[];
  return new Map(tables.map(({ name }) => [
    name,
    (db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[])
      .map((c) => c.name),
  ]));
}

for (const database of ["main", "ephemeral"] as const) {
  Deno.test(`inventory: every ${database} table and column is classified`, () => {
    const storage = openStorage(":memory:");
    try {
      const actual = columnsByTable(storage[database]);
      const rules = INVENTORY.filter((r) => r.database === database);
      assertEquals(
        rules.map((r) => r.table).toSorted(),
        [...actual.keys()].toSorted(),
        "tables in the migrations and in the inventory differ",
      );
      for (const rule of rules) {
        assert(rule.reason.length > 0, `${rule.table}: reason`);
        if (rule.rows === "delete") {
          // The whole row goes, so there are no columns to classify.
          assertEquals("columns" in rule, false, rule.table);
          continue;
        }
        assertEquals(
          Object.keys(rule.columns).toSorted(),
          actual.get(rule.table)!.toSorted(),
          `${rule.table}: columns in the migrations and in the inventory differ`,
        );
        for (const [column, policy] of Object.entries(rule.columns)) {
          assert(
            policy.reason.length > 0,
            `${rule.table}.${column}: reason`,
          );
        }
      }
    } finally {
      storage.close();
    }
  });
}

Deno.test("inventory: an anonymise rule assigns every column it says it changes", () => {
  for (const rule of INVENTORY) {
    if (rule.rows !== "anonymise") continue;
    const set = `${rule.setTx ?? ""}, ${rule.setJob ?? ""}`;
    for (const [column, policy] of Object.entries(rule.columns)) {
      const assigned = new RegExp(`(^|[ ,])${column} = `).test(set);
      assertEquals(
        assigned,
        policy.action !== "retain",
        `${rule.table}.${column} is ${policy.action}`,
      );
    }
  }
});

Deno.test("inventory: every statement is valid SQL and uses known parameters", () => {
  const storage = openStorage(":memory:");
  try {
    for (const rule of INVENTORY) {
      for (const phase of ["tx", "job"] as const) {
        const sql = ruleSql(rule, phase);
        if (sql === undefined) continue;
        for (const param of paramsIn(sql)) {
          assert(PARAMS.includes(param), `${rule.table}: $${param}`);
        }
        storage[rule.database].prepare(sql);
      }
    }
  } finally {
    storage.close();
  }
});

Deno.test("inventory: children are deleted before their parents", () => {
  // Children are deleted before their parents, or foreign keys fail.
  const order = INVENTORY.filter((r) => r.rows !== "retain").map((r) =>
    r.table
  );
  const before = (a: string, b: string) =>
    assert(order.indexOf(a) < order.indexOf(b), `${a} runs before ${b}`);
  before("session_refresh_history", "sessions");
  before("sessions", "devices");
  before("unlock_attempts", "unlock_issued");
});
