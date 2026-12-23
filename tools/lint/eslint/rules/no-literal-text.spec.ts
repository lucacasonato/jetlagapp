import { component, svelteTester, UI_FILE } from "../tester.ts";
import rule from "./no-literal-text.ts";

const bad = (name: string, code: string, errors = 1) => ({
  name,
  code,
  filename: UI_FILE,
  errors,
});
const good = (name: string, code: string, filename = UI_FILE) => ({
  name,
  code,
  filename,
});

svelteTester().run("no-literal-text", rule, {
  invalid: [
    bad("fails: text node", component("<p>Hello there</p>")),
    bad("fails: text next to an element", component("<p>Hi <b>{name}</b></p>")),
    bad("fails: string in a mustache child", component('<p>{"Hello"}</p>')),
    bad(
      "fails: strings in a conditional child",
      component('<p>{ok ? "Yes" : "No"}</p>'),
    ),
    bad("fails: template literal child", component("<p>{`Hello ${name}`}</p>")),
    bad(
      "fails: label, title, placeholder, alt as static attributes",
      component(
        '<Field label="Name" title="T" placeholder="Type here" alt="Map" />',
      ),
      4,
    ),
    bad(
      "fails: string in an attribute expression",
      component('<Field label={"Name"} />'),
    ),
    bad(
      "fails: template literal in an attribute",
      component("<Field label={`Hello ${name}`} />"),
    ),
    bad("fails: aria-label", component('<button aria-label="Close"></button>')),
    bad(
      "fails: aria-description and aria-valuetext",
      component('<div aria-description="Info" aria-valuetext="Half"></div>'),
      2,
    ),
    bad(
      "fails: object property in the script",
      component("", 'const tab = { id: 1, label: "Map" };'),
    ),
    bad(
      "fails: announce() in the script",
      component("", 'announce("Timer started"); a11y.announce("Done");'),
      2,
    ),
    bad(
      "fails: announce() in an event handler",
      component('<button onclick={() => announce("Sent")}></button>'),
    ),
    bad(
      "fails: text-bearing property in a story arg",
      `<script module lang="ts">
  const { Story } = defineMeta({ title: "Foundations/Text", args: { label: "Ask a question" } });
</script>`,
    ),
    bad(
      "fails: non-Latin text",
      component("<p>質問する</p>"),
    ),
  ],
  valid: [
    good(
      "passes: a message through a component",
      component("<Text msg={label} />", "const { label } = $props();"),
    ),
    good(
      "passes: punctuation, digits and symbols",
      component("<p>· 12:04 → 3/5 …</p>"),
    ),
    good("passes: an empty alt", component('<img alt="" />')),
    good(
      "passes: non-text attributes",
      component(
        '<div class="a b" id="x" data-testid="Radar" role="status"></div>',
      ),
    ),
    good(
      "passes: an aria attribute that is not text",
      component('<div aria-live="polite" aria-hidden="true"></div>'),
    ),
    good("passes: a number in a text prop", component("<Field label={3} />")),
    good("passes: a dynamic value", component("<Field label={t(key)} />")),
    good(
      "passes: story metadata",
      `<script module lang="ts">
  const { Story } = defineMeta({
    title: "Foundations/Text",
    parameters: { status: "stable", docs: { description: { component: "About the text component." } } },
    args: { msg: fixture },
  });
</script>`,
    ),
    good(
      "passes: text inside <style> and <script>",
      `<script lang="ts">\n  const x = 1;\n</script>\n<style>\n  .a { color: red; }\n</style>`,
    ),
    good(
      "passes: outside the UI scope",
      component("<p>Hello there</p>"),
      "packages/client/src/Example.svelte",
    ),
    good(
      "passes: a test file",
      component("<p>Hello there</p>"),
      "packages/ui/src/Example.test.svelte",
    ),
  ],
});
