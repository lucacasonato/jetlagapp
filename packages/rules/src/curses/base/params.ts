// Public cast parameters that a base curse needs from the hider (01 §5.5).
import type { CardDef } from "../../catalog/card-schema.ts";
import type { Rejection } from "../../harness.ts";

/**
 * Distant Cuisine: the seekers must find a restaurant of a country at least as
 * far away as the hider's, so the hider's country is public (`params.country`).
 */
export function checkCastParams(
  def: CardDef,
  params: Readonly<Record<string, unknown>>,
): Rejection | null {
  if (def.id === "curse_distant_cuisine") {
    const c = params["country"];
    if (typeof c !== "string" || c.trim() === "" || c.length > 80) {
      return { code: "error.curse_country_required" };
    }
  }
  return null;
}
