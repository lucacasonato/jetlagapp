// Vite's `?raw` imports (the icon sprite). Storybook and the apps build with
// Vite, so this is the only bundler feature `@jetlag/ui` relies on.
declare module "*.svg?raw" {
  const content: string;
  export default content;
}
