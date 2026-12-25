// Which sign-in providers to list, and in what order (04 §5.4). Apple's and
// Google's rules do not fix an order; each platform puts its own provider
// first: Google on Android, Apple everywhere else.

import type { Look } from "../context/theme.ts";

export type SocialProvider = "apple" | "google";

export function socialProviderOrder(look: Look): readonly SocialProvider[] {
  return look === "android" ? ["google", "apple"] : ["apple", "google"];
}
