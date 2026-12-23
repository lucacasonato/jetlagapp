import { fixtureTests } from "../testing.ts";

const UI = "packages/ui/src/x.tsx";

fixtureTests("no-raw-style", [
  {
    name: "fails: style prop",
    file: UI,
    source: "export const A = () => <div style={s} />;",
    count: 1,
  },
  {
    name: "fails: style prop with a string",
    file: UI,
    source: 'export const A = () => <div style="margin: 0" />;',
    count: 1,
  },
  {
    name: "fails: hex colour",
    file: UI,
    source: 'const c = "#fff"; const d = "#1A2B3C"; const e = "#ffffff80";',
    count: 3,
  },
  {
    name: "fails: colour functions",
    file: UI,
    source:
      'const a = "rgb(0, 0, 0)"; const b = `oklch(0.5 0.1 200)`; const c = "color-mix(in srgb, red, blue)";',
    count: 3,
  },
  {
    name: "fails: colour inside a longer value",
    file: UI,
    source: 'const a = "1px solid #ccc"; const b = "bg-[#123456]";',
    count: 2,
  },
  {
    name: "fails: sizes with units",
    file: UI,
    source:
      'const a = "12px"; const b = "1.5rem"; const c = "100vh"; const d = "0 8px";',
    count: 4,
  },
  {
    name: "fails: arbitrary tailwind size",
    file: UI,
    source: 'export const A = () => <div className="w-[13px]" />;',
    count: 1,
  },
  {
    name: "fails: numeric size props",
    file: UI,
    source:
      "export const A = () => <Box width={24} padding={8} gap={-4} />; const s = { fontSize: 14, borderRadius: 4 };",
    count: 5,
  },
  {
    name: "fails: element.style writes",
    file: UI,
    source:
      'el.style.width = "10px"; el.style.setProperty("--x", v); el.style = v;',
    count: 4,
  },
  {
    name: "fails: setAttribute style",
    file: UI,
    source: 'el.setAttribute("style", v);',
    count: 1,
  },
  {
    name: "fails in apps/web and apps/gallery",
    file: "apps/web/src/screens/x.tsx",
    source: 'const c = "#fff";',
    count: 1,
  },
  {
    name: "fails in apps/gallery",
    file: "apps/gallery/src/x.tsx",
    source: 'const c = "#fff";',
    count: 1,
  },
  {
    name: "passes: tokens and class names",
    file: UI,
    source: `export const A = () => (
      <Stack gap="md" padding="lg" className="card primary" tone="danger" />
    );
    const c = "var(--sys-text-primary)";`,
    count: 0,
  },
  {
    name: "passes: zero sizes and non-size numbers",
    file: UI,
    source: `export const A = () => <Box gap={0} columns={3} opacity={0.5} />;
    const s = { width: 0, count: 24, zIndex: 2 };
    const z = "0px"; const w = "0";`,
    count: 0,
  },
  {
    name: "passes: ordinary strings that look a bit like styles",
    file: UI,
    source:
      'const a = "#section"; const b = "see #5"; const c = "item-12px-thing"; const d = "color"; const e = "em";',
    count: 0,
  },
  {
    name: "passes: reading styles and unrelated setAttribute",
    file: UI,
    source: 'const w = el.style.width; el.setAttribute("role", "button");',
    count: 0,
  },
  {
    name: "passes in tests",
    file: "packages/ui/src/x.test.tsx",
    source: 'const c = "#fff"; const s = <div style={s} />;',
    count: 0,
  },
  {
    name: "passes outside UI paths",
    file: "packages/client/src/x.tsx",
    source: 'const c = "#fff"; const s = <div style={s} />;',
    count: 0,
  },
]);
