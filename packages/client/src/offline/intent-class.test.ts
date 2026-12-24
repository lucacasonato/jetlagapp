import { describe, expect, test } from "vitest";
import {
  classifierFromRules,
  offlineMessageKey,
  OfflineRefusal,
  onlineOnlyClassifier,
  type RulesClass,
} from "./intent-class.ts";

// The shape of `intentClass` in `@jetlag/rules` (RULES-13).
const table: Record<string, RulesClass> = {
  PostMessage: "Q",
  SendAnswer: "R",
  Pause: "R",
  AskQuestion: "R",
  CastCurse: "O",
  PlayDrawPowerup: "O",
  EarnReward: "system",
};
const intentClass = (type: string): RulesClass => table[type] ?? "O";

describe("classifier from the rules classes", () => {
  const classify = classifierFromRules(intentClass);

  test("Q is optimistic, R is queued, O is online-only", () => {
    expect(classify("PostMessage").class).toBe("optimistic");
    expect(classify("AskQuestion").class).toBe("queued");
    expect(classify("CastCurse").class).toBe("online_only");
  });

  test("answers and pauses are critical; a pause cannot be cancelled", () => {
    expect(classify("SendAnswer")).toMatchObject({
      class: "queued",
      critical: true,
      cancelable: true,
    });
    expect(classify("Pause")).toMatchObject({
      critical: true,
      cancelable: false,
    });
    expect(classify("AskQuestion").critical).toBe(false);
  });

  test("online-only reasons come from 03 §9.2, with a generic default", () => {
    expect(classify("CastCurse").reason).toBe("curse_conditions");
    expect(classify("PlayDrawPowerup").reason).toBe("server_draw");
    expect(classify("SomethingNew").reason).toBe("needs_connection");
  });

  test("a system intent is never queued by a client", () => {
    expect(classify("EarnReward").class).toBe("online_only");
  });
});

describe("refusal", () => {
  test("unknown intents are online-only", () => {
    expect(onlineOnlyClassifier("Whatever").class).toBe("online_only");
  });

  test("the message key is an `error.offline.*` catalog key", () => {
    expect(offlineMessageKey("needs_connection")).toBe(
      "error.offline.needs_connection",
    );
    const refusal = new OfflineRefusal("CastCurse", "curse_conditions");
    expect(refusal.messageKey).toBe("error.offline.curse_conditions");
    expect(refusal.intentType).toBe("CastCurse");
  });
});
