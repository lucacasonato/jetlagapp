// What the join views take (03 §2.2, H2 and H3).
import type { SizeName, TextContent, UserText } from "@jetlag/ui";

/** What an invite link answered, as the landing page shows it. */
export type LandingView =
  | { readonly kind: "loading" }
  | {
    readonly kind: "ready";
    readonly name: UserText;
    readonly host: UserText;
    readonly count: number;
    readonly max: number;
    readonly size: SizeName;
    readonly mapTitle?: UserText | undefined;
    readonly startsAt?: Temporal.ZonedDateTime | undefined;
    readonly joining: boolean;
    /** Joining failed after the preview worked. */
    readonly error?: TextContent | undefined;
  }
  | { readonly kind: "started" }
  | { readonly kind: "deleted" }
  | { readonly kind: "full" }
  | { readonly kind: "invalid" }
  | { readonly kind: "failed"; readonly error: TextContent };
