// Deck advisories of a map (02 §1.11, 01 §5.6): curses that can never be
// cast on this map, found with the deck builder's own rules.
import {
  type DeckRecommendation,
  layersWithFeatures,
  type ValidationCode,
} from "@jetlag/geo/format";
import {
  deckAdvisories,
  type MapDeckInput,
  type RemovalAdviceId,
} from "@jetlag/rules";
import type { BuildFacts, BundleBody } from "./facts.ts";

/**
 * Countries with limited or no Google Street View coverage (curated, 02 §1.11).
 * Curse of the Unguided Tourist needs Street View.
 */
export const LIMITED_STREET_VIEW_COUNTRIES: ReadonlySet<string> = new Set([
  "CN",
  "DE",
  "IR",
]);

/** The validation code behind each piece of advice that a map can trigger. */
const CODE_OF_ADVICE: Partial<Record<RemovalAdviceId, ValidationCode>> = {
  no_bridges: "NO_BRIDGES",
  limited_street_view: "NO_STREET_VIEW",
  no_airports: "NO_COMMERCIAL_AIRPORT",
  no_post_offices: "NO_POST_OFFICE",
  no_museums: "NO_MUSEUM",
  no_water: "NO_WATER",
  // The curse needs Google ratings that the map cannot hold (Q-RULE-29).
  google_dependent: "ASSERTED_ONLY_CURSE",
};

/** What the deck builder needs to know about the map. */
export function deckInput(bundle: BundleBody, facts: BuildFacts): MapDeckInput {
  return {
    layersWithFeatures: layersWithFeatures(bundle),
    limitedStreetView: facts.country !== undefined &&
      LIMITED_STREET_VIEW_COUNTRIES.has(facts.country),
  };
}

/**
 * Cards of both sets that the map advises to remove, with the code that says
 * why. Map advice comes pre-ticked in room creation (the deck builder's
 * `removeByDefault`). `ASSERTED_ONLY_CURSE` is an optional removal.
 */
export function deckRecommendations(
  bundle: BundleBody,
  facts: BuildFacts,
): DeckRecommendation[] {
  const out: DeckRecommendation[] = [];
  const seen = new Set<string>();
  const advisories = deckAdvisories(
    ["base", "expansion1"],
    deckInput(bundle, facts),
  );
  for (const a of advisories) {
    const reason = CODE_OF_ADVICE[a.adviceId];
    if (reason === undefined || seen.has(`${a.defId} ${reason}`)) continue;
    seen.add(`${a.defId} ${reason}`);
    out.push({ card: a.defId, reason });
  }
  return out;
}
