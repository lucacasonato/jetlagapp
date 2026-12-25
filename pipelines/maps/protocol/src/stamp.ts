// Who made an author decision, and when (02 §1.10). Shared by the transit
// overrides and the feature decisions.
import { z } from "zod";
import { InstantString } from "@jetlag/geo/format";

export const DecisionId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export type DecisionId = z.infer<typeof DecisionId>;

/** A code of the message catalog (`closed_permanently`, `not_public`), not prose. */
export const ReasonCode = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

/** `by` is a user id. `note` is author content, shown to the author only. */
export const DecisionStamp = z.object({
  id: DecisionId,
  by: z.string().min(1).max(80),
  at: InstantString,
  reason: ReasonCode.optional(),
  note: z.string().max(500).optional(),
});
export type DecisionStamp = z.infer<typeof DecisionStamp>;
