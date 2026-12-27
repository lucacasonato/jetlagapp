// What the screen that approves a code of the admin CLI shows (CLI-06). The
// controller (`lib/controllers/admin-approve.ts`) decides the state.
import type { TextContent } from "@jetlag/ui";

export type CodePhase =
  | "awaiting"
  | "verifying"
  | "wrong"
  | "expired"
  | "rateLimited";

export type ApprovalState =
  /** Finding out whether the account is an admin. */
  | { step: "checking" }
  | { step: "checkFailed" }
  | { step: "notAdmin" }
  | {
    step: "enter";
    status: "idle" | "error" | "verifying";
    error?: TextContent | undefined;
  }
  /** The api wants a fresh sign-in: passkey or email code. */
  | {
    step: "stepUp";
    passkeys: boolean;
    busy?: "passkey" | "email" | undefined;
    /** Not a failure: the passkey sheet was closed. */
    notice?: TextContent | undefined;
    error?: TextContent | undefined;
  }
  | {
    step: "code";
    email: string;
    phase: CodePhase;
    attemptsLeft?: number | undefined;
    error?: TextContent | undefined;
    resendNotice?: TextContent | undefined;
  }
  | { step: "approved"; code: string };
