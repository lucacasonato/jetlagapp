import type { StorybookConfig } from "@storybook/svelte-vite";

const config: StorybookConfig = {
  framework: "@storybook/svelte-vite",
  // Stories sit next to their components in `@jetlag/ui` (04 §6.6).
  stories: ["../../../packages/ui/src/**/*.stories.svelte"],
  addons: ["@storybook/addon-a11y"],
  core: { disableTelemetry: true },
};

export default config;
