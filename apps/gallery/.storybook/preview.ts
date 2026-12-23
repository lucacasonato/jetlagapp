import "@jetlag/tokens/fonts.css";
import "@jetlag/tokens/tokens.css";
import { loadTemporal } from "@jetlag/time";
import { isComponentStatus } from "@jetlag/ui";
import type { Decorator, Preview } from "@storybook/svelte-vite";
import {
  DEFAULT_GLOBALS,
  DENSITIES,
  DIRECTIONS,
  FONT_SCALES,
  LOCALES,
  LOOKS,
  readGlobals,
  ROLES,
  THEMES,
  TIME_ZONES,
  UNITS,
} from "../src/globals.ts";
import Stage from "../src/Stage.svelte";

// Stories build Temporal values, so it has to exist before they load.
await loadTemporal();

// The stage is always drawn in the light theme. Frames carry their own.
document.documentElement.setAttribute("data-theme", "light");

const withStage: Decorator = (_story, context) => {
  const status: unknown = context.parameters["status"];
  if (!isComponentStatus(status)) {
    throw new Error(
      `Story ${context.id} must set parameters.status to draft, beta or stable (04 §7.1).`,
    );
  }
  return {
    Component: Stage,
    props: {
      globals: readGlobals(context.globals),
      status,
      title: context.title,
    },
  };
};

function toolbar(
  description: string,
  icon: string,
  values: readonly string[],
) {
  return {
    description,
    toolbar: {
      icon,
      dynamicTitle: true,
      items: values.map((value) => ({ value, title: value })),
    },
  };
}

const preview: Preview = {
  decorators: [withStage],
  initialGlobals: { ...DEFAULT_GLOBALS },
  globalTypes: {
    look: toolbar("Platform look", "mobile", LOOKS),
    theme: toolbar("Theme", "paintbrush", THEMES),
    role: toolbar("Role", "user", ROLES),
    density: toolbar("Density", "zoom", DENSITIES),
    dir: toolbar("Direction", "transfer", DIRECTIONS),
    locale: toolbar("Locale", "globe", LOCALES),
    fontScale: toolbar("Font scale, percent", "accessibility", FONT_SCALES),
    units: toolbar("Game units (none: outside a game)", "ruler", UNITS),
    timeZone: toolbar("Game time zone", "time", TIME_ZONES),
  },
  parameters: {
    layout: "fullscreen",
    controls: { expanded: true },
    // The a11y suite (e2e/a11y.spec.ts) is the gate. The addon's own run
    // after each story would race it for axe ("Axe is already running"). The
    // addon's panel still runs axe on demand.
    a11y: { test: "off" },
  },
};

export default preview;
