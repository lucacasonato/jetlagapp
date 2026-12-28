// Vite's `?raw` imports (the icon sprite) and `import.meta.glob` (the sign-in
// marks). Storybook and the apps build with Vite, so these are the only
// bundler features `@jetlag/ui` relies on.
declare module "*.svg?raw" {
  const content: string;
  export default content;
}

// An SVG's URL, for files that must stay byte for byte (Apple's logo).
declare module "*.svg?url" {
  const url: string;
  export default url;
}

interface ImportMeta {
  glob<T = unknown>(
    pattern: string,
    options: { eager: true; query: string; import: string },
  ): Record<string, T>;
  /** Lazy form: each entry loads its module (or, with `?url`, its URL) on demand. */
  glob<T = unknown>(
    pattern: string | readonly string[],
    options?: { query?: string; import?: string },
  ): Record<string, () => Promise<T>>;
}

// The map's own stylesheet, imported for its side effect by `MapView`.
declare module "@jetlag/map/maplibre.css";

// The surface (`@jetlag/map`) asks the bundler for MapLibre's worker file.
declare module "maplibre-gl/dist/maplibre-gl-worker.mjs?url" {
  const url: string;
  export default url;
}
