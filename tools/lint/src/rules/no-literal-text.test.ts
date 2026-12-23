import { fixtureTests } from "../testing.ts";

const UI = "packages/ui/src/x.tsx";

fixtureTests("no-literal-text", [
  {
    name: "fails: JSX text",
    file: UI,
    source: "export const A = () => <p>Hello there</p>;",
    count: 1,
  },
  {
    name: "fails: string in a JSX child expression",
    file: UI,
    source: 'export const A = () => <p>{"Hello"}</p>;',
    count: 1,
  },
  {
    name: "fails: strings in a conditional child",
    file: UI,
    source: 'export const A = () => <p>{ok ? "Yes" : "No"}</p>;',
    count: 1,
  },
  {
    name: "fails: template literal child",
    file: UI,
    source: "export const A = () => <p>{`Hello ${name}`}</p>;",
    count: 1,
  },
  {
    name: "fails: label, title, placeholder, alt",
    file: UI,
    source:
      'export const A = () => <Field label="Name" title="T" placeholder="Type here" alt="Map" />;',
    count: 4,
  },
  {
    name: "fails: aria-label",
    file: UI,
    source: 'export const A = () => <button aria-label="Close" />;',
    count: 1,
  },
  {
    name: "fails: accessibilityLabel and hint",
    file: UI,
    source:
      'export const A = () => <View accessibilityLabel="Close" accessibilityHint={"Closes it"} />;',
    count: 2,
  },
  {
    name: "fails: object property",
    file: UI,
    source: 'export const tab = { id: 1, label: "Map" };',
    count: 1,
  },
  {
    name: "fails: announce()",
    file: UI,
    source: 'announce("Timer started"); a11y.announce("Done");',
    count: 2,
  },
  {
    name: "fails: non-English letters",
    file: UI,
    source: "export const A = () => <p>Привет</p>;",
    count: 1,
  },
  {
    name: "fails in apps/web",
    file: "apps/web/src/x.tsx",
    source: "export const A = () => <p>Hello</p>;",
    count: 1,
  },
  {
    name: "fails in apps/gallery",
    file: "apps/gallery/src/x.tsx",
    source: "export const A = () => <p>Hello</p>;",
    count: 1,
  },
  {
    name: "passes: messages from the catalog",
    file: UI,
    source: `export const A = () => (
      <Field label={m.name()} aria-label={m.close()} placeholder={msg}>
        {m.title({ n })}
      </Field>
    );
    announce(m.started());`,
    count: 0,
  },
  {
    name: "passes: punctuation, numbers and symbols",
    file: UI,
    source: `export const A = () => <p>{"·"} - 12 → {"–"}<b>:</b></p>;
    export const x = { label: "…" };`,
    count: 0,
  },
  {
    name: "passes: non-text attributes",
    file: UI,
    source:
      'export const A = () => <div className="card" id="main" data-x="Hello" aria-hidden="true" aria-labelledby="title-id" role="button" />;',
    count: 0,
  },
  {
    name: "passes: non-text object keys",
    file: UI,
    source: 'export const x = { type: "button", kind: "primary" };',
    count: 0,
  },
  {
    name: "passes in tests",
    file: "packages/ui/src/x.test.tsx",
    source: "export const A = () => <p>Hello</p>;",
    count: 0,
  },
  {
    name: "passes outside UI paths",
    file: "packages/client/src/x.tsx",
    source: "export const A = () => <p>Hello</p>;",
    count: 0,
  },
]);
