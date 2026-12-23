Deno.test("dbg", () => {
  const plugin: Deno.lint.Plugin = {
    name: "d",
    rules: {
      r: {
        create() {
          return {
            Literal(n) {
              console.log(JSON.stringify([n.value, typeof n.value, n.raw]));
            },
          };
        },
      },
    },
  };
  Deno.lint.runPlugin(
    plugin,
    "a.ts",
    "const x = 1_700_000_000_000; const y = 1700000000000;",
  );
});
