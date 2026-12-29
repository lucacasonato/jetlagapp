// Areas as the map editor shows them (02 §1.7): in the viewer's units, which
// the message context carries (the game's, else the account's preference,
// else the device's measurement system), and in the unit for the size: m²,
// ha or km²; acres or sq mi (`areaIn` of `@jetlag/i18n`).
import { areaIn, type FormatContext, localeUnits } from "@jetlag/i18n";
import type { UnitSystem } from "@jetlag/rules";
import type { MsgRef } from "../msg.ts";

/** The unit system messages are formatted in. */
export function unitsOf(c: FormatContext): UnitSystem {
  return c.units ?? localeUnits(c.locale);
}

const KEYS = {
  m2: "maps.editor.area.m2",
  ha: "maps.editor.area.ha",
  km2: "maps.editor.area.km2",
  acre: "maps.editor.area.acres",
  sqmi: "maps.editor.area.sqMi",
} as const;

/** An area in square metres as a message: "5,000 m²", "25 ha", "129 km²". */
export function areaMessage(squareMetres: number, units: UnitSystem): MsgRef {
  const { unit, value } = areaIn(squareMetres, units);
  return { key: KEYS[unit], params: { area: value } };
}
