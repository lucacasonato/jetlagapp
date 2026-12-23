import { component, svelteTester, UI_FILE } from "../tester.ts";
import rule from "./no-raw-style.ts";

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

svelteTester().run("no-raw-style", rule, {
  invalid: [
    bad("fails: style attribute", component('<div style="color: red"></div>')),
    bad(
      "fails: style attribute with an expression",
      component("<div style={css}></div>"),
    ),
    bad("fails: style on a component", component('<Box style="margin: 0" />')),
    bad("fails: style directive", component("<div style:color={c}></div>")),
    bad(
      "fails: style directive with a size",
      component('<div style:width="12px"></div>'),
    ),
    bad(
      "fails: custom property directive with a raw colour",
      component('<div style:--wp-bg="#ff0000"></div>'),
    ),
    bad(
      "fails: custom property directive with a raw size",
      component('<div style:--wp-gap="12px"></div>'),
    ),
    bad("fails: hex colour in fill", component('<path fill="#ff0000" />')),
    bad("fails: rgb() in stroke", component('<path stroke="rgb(0, 0, 0)" />')),
    bad(
      "fails: colour in a <style> block",
      `<div></div>\n<style>\n  .a { color: #fff; }\n</style>`,
    ),
    bad(
      "fails: rgba() in a <style> block",
      `<div></div>\n<style>\n  .a { background: rgba(0, 0, 0, 0.5); }\n</style>`,
    ),
    bad("fails: el.style write", component("", "el.style.color = c;")),
    bad("fails: nested style write", component("", "el.style.cssText = c;")),
    bad(
      "fails: setAttribute style",
      component("", 'el.setAttribute("style", c);'),
    ),
    bad(
      "fails: style.setProperty",
      component("", 'el.style.setProperty("--a", c);'),
    ),
    bad("fails: colour in a string", component("", 'const c = "#ff0000";')),
    bad("fails: size in a string", component("", 'const s = "12px";')),
    bad(
      "fails: size in a template literal",
      component("", "const s = `${a} 1.5rem`;"),
    ),
    bad(
      "fails: bare number in a size prop",
      component("", "const s = { width: 320 };"),
    ),
    bad(
      "fails: bare number in a size prop in a template expression",
      component("<Box padding={{ top: 8 }} />"),
    ),
  ],
  valid: [
    good(
      "passes: markup with no styling",
      component('<div class="a"><Text msg={m} /></div>'),
    ),
    good(
      "passes: a custom property directive that passes a token",
      component("<div style:--wp-gap={`var(--wp-space-${gap})`}></div>"),
    ),
    good(
      "passes: a custom property directive with a static token",
      component('<div style:--wp-gap="var(--wp-space-400)"></div>'),
    ),
    good(
      "passes: token colours in a <style> block",
      `<div></div>\n<style>\n  .a { color: var(--wp-sys-text-primary); background: color-mix(in srgb, var(--wp-accent) 12%, transparent); }\n</style>`,
    ),
    good(
      "passes: sizes in a <style> block",
      `<div></div>\n<style>\n  .a { inline-size: 390px; box-shadow: 0 0 0 1px var(--wp-sys-border-subtle); }\n</style>`,
    ),
    good(
      "passes: a token colour in fill",
      component('<path fill="currentColor" />'),
    ),
    good(
      "passes: an anchor that looks like a colour",
      component('<a href="#fee"></a>'),
    ),
    good(
      "passes: zero sizes",
      component("", "const s = { width: 0 }; const z = '0px';"),
    ),
    good(
      "passes: token strings",
      component("", 'const s = "var(--wp-space-400)";'),
    ),
    good("passes: import paths", component("", 'import x from "./12px.css";')),
    good(
      "passes: outside the UI scope",
      component('<div style="color: red"></div>'),
      "packages/client/src/Example.svelte",
    ),
    good(
      "passes: a test file",
      component('<div style="color: red"></div>'),
      "packages/ui/src/Example.test.svelte",
    ),
  ],
});
