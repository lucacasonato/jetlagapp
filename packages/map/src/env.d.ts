// Vite's `?url` import: the URL of a file the bundler serves.
declare module "*?url" {
  const url: string;
  export default url;
}
