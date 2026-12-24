// Pip layout of a six-sided die, and the shared shape of a roll or a flip.

export type PipPlace =
  | "tl"
  | "tc"
  | "tr"
  | "ml"
  | "mc"
  | "mr"
  | "bl"
  | "bc"
  | "br";

/** Where the pips of each face go on a 3 by 3 grid. */
export const FACE_PIPS: Readonly<Record<number, readonly PipPlace[]>> = {
  1: ["mc"],
  2: ["tl", "br"],
  3: ["tl", "mc", "br"],
  4: ["tl", "tr", "bl", "br"],
  5: ["tl", "tr", "mc", "bl", "br"],
  6: ["tl", "tr", "ml", "mr", "bl", "br"],
};

export function faceName(face: number): string {
  return `face-${face}`;
}

/** Who produced a result (RULES-08, RULES-10b). */
export type RollSource = "server" | "physical";

export type CoinSide = "heads" | "tails";
export const COIN_SIDES: readonly CoinSide[] = ["heads", "tails"];
