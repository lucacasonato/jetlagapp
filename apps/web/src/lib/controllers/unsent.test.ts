import { memoryDurable, TABLE } from "@jetlag/client";
import { expect, test } from "vitest";
import { readUnsent } from "./unsent.ts";

async function outboxWith(records: { type: string; status: string }[]) {
  const durable = memoryDurable();
  await durable.commit(records.map((record, index) => ({
    op: "put" as const,
    table: TABLE.outbox,
    key: `req_${index}`,
    value: { requestId: `req_${index}`, ...record },
  })));
  return durable;
}

test("only changes that still wait count, and the markers do not", async () => {
  expect(await readUnsent(memoryDurable())).toBe(0);
  const durable = await outboxWith([
    { type: "SendAnswer", status: "queued" },
    { type: "SendMessage", status: "sending" },
    { type: "SendMessage", status: "delivered" },
    { type: "SendAnswer", status: "rejected" },
    { type: "MarkChannelRead", status: "queued" },
    { type: "MarkVoicePlayed", status: "queued" },
  ]);
  expect(await readUnsent(durable)).toBe(2);
});

test("a store that cannot be read says none, so signing out is not blocked", async () => {
  const broken = { list: () => Promise.reject(new Error("closed")) };
  expect(await readUnsent(broken)).toBe(0);
});
