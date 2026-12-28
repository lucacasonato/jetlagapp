import { describe, expect, test } from "vitest";
import {
  FOCUS_GAP,
  FOCUS_MARGIN,
  type FocusInput,
  layoutFocus,
} from "./focus-layout.ts";

const SAFE = { top: 50, bottom: 800, left: 0, right: 390 };
const PILL = { width: 330, height: 56 };
const MENU = { width: 240, height: 200 };

const input = (
  bubble: Partial<FocusInput["bubble"]>,
  extra: Partial<FocusInput> = {},
): FocusInput => ({
  bubble: { x: 40, y: 300, width: 200, height: 60, ...bubble },
  safe: SAFE,
  pill: PILL,
  menu: MENU,
  own: false,
  rtl: false,
  ...extra,
});

describe("layoutFocus", () => {
  test("a message with room around it stays where it was", () => {
    const out = layoutFocus(input({}));
    expect(out.bubble).toEqual({ y: 300, height: 60 });
    expect(out.pill).toEqual({ x: 40, y: 300 - FOCUS_GAP - 56 });
    expect(out.menu).toEqual({ x: 40, y: 360 + FOCUS_GAP });
  });

  test("near the top it moves down below the pill", () => {
    const out = layoutFocus(input({ y: 60 }));
    expect(out.bubble.y).toBe(SAFE.top + FOCUS_MARGIN + 56 + FOCUS_GAP);
    expect(out.pill!.y).toBe(SAFE.top + FOCUS_MARGIN);
  });

  test("near the bottom it moves up above the menu", () => {
    const out = layoutFocus(input({ y: 700 }));
    expect(out.menu!.y + MENU.height).toBe(SAFE.bottom - FOCUS_MARGIN);
  });

  test("a message too tall for the room is cut short under the pill", () => {
    const out = layoutFocus(input({ y: 0, height: 900 }));
    expect(out.bubble.y).toBe(SAFE.top + FOCUS_MARGIN + 56 + FOCUS_GAP);
    expect(out.menu!.y + MENU.height).toBe(SAFE.bottom - FOCUS_MARGIN);
    expect(out.bubble.height).toBeLessThan(900);
  });

  test("own messages line up with the end, and stay on screen", () => {
    const out = layoutFocus(input({ x: 150, width: 220 }, { own: true }));
    expect(out.menu!.x).toBe(150 + 220 - MENU.width);
    expect(out.pill!.x).toBe(150 + 220 - PILL.width);
    // A pill that would run off the edge is pushed back inside.
    const late = layoutFocus(input({ x: 200, width: 150 }));
    expect(late.pill!.x).toBe(SAFE.right - FOCUS_MARGIN - PILL.width);
    const rtl = layoutFocus(
      input({ x: 100, width: 220 }, { own: true, rtl: true }),
    );
    expect(rtl.menu!.x).toBe(100);
  });

  test("with the picker open everything stays above the sheet, with no menu", () => {
    const out = layoutFocus(input({ y: 600 }, { menu: undefined, floor: 422 }));
    expect(out.menu).toBeUndefined();
    expect(out.bubble.y + out.bubble.height).toBe(422 - FOCUS_MARGIN);
  });
});
