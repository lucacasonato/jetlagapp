// Bundles the spike page into `dist/`. The packages are imported by relative
// path, so nothing here needs workspace resolution. A plain object, because
// `vite` is not resolvable from here (it comes in through vitest).
export default {
  root: new URL(".", import.meta.url).pathname,
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    modulePreload: false,
  },
};
