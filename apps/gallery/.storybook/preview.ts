import "@jetlag/tokens/fonts.css";
import "@jetlag/tokens/tokens.css";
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
} from "../src/globals.ts";
import Stage from "../src/Stage.svelte";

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
  },
  parameters: {
    layout: "fullscreen",
    controls: { expanded: true },
  },
};

export default preview;
