import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

// Used by Storybook and by `vite preview` over the static build.
export default defineConfig({
  plugins: [svelte()],
  // One Svelte runtime for the gallery and the workspace packages.
  resolve: { dedupe: ["svelte"] },
});
