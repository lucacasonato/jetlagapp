// Vite's `?raw` imports (the icon sprite) and `import.meta.glob` (the sign-in
// marks). Storybook and the apps build with Vite, so these are the only
// bundler features `@jetlag/ui` relies on.
declare module "*.svg?raw" {
  const content: string;
  export default content;
}

interface ImportMeta {
  glob<T = unknown>(
    pattern: string,
    options: { eager: true; query: string; import: string },
  ): Record<string, T>;
}
