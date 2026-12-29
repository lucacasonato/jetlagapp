// A build cuts the region's extract to the map before the layers (the frame
// and near cuts of the `clip` step). This checks, with the real tools, that
// the cut changes nothing: the same request built from the uncut extract
// publishes the same objects, byte for byte.
import type { BuildRequest } from "@jetlag/maps-protocol";
import { type BuildDeps, runBuild } from "./build.ts";
import { MemoryStore } from "./store.ts";
import type { Tools } from "./tools.ts";

/**
 * The tools with the cuts of the `clip` step turned off: they copy the
 * whole extract. The cuts are the only `smart` extracts that keep
 * boundaries whole.
 */
export function uncutTools(tools: Tools): Tools {
  return Object.create(tools, {
    extract: {
      value: ((input, output, bbox, strategy, relationTypes) =>
        strategy === "smart" && relationTypes?.includes("boundary")
          ? Deno.copyFile(input, output)
          : tools.extract(
            input,
            output,
            bbox,
            strategy,
            relationTypes,
          )) satisfies Tools["extract"],
    },
  }) as Tools;
}

/** Objects that differ between the two stores, by key. Empty: the same. */
export function differences(a: MemoryStore, b: MemoryStore): string[] {
  const keys = new Set([...a.objects.keys(), ...b.objects.keys()]);
  const out: string[] = [];
  for (const key of [...keys].sort()) {
    if (!key.startsWith("pm/")) continue;
    const x = a.objects.get(key);
    const y = b.objects.get(key);
    if (
      !x || !y || x.byteLength !== y.byteLength ||
      !x.every((v, i) => v === y[i])
    ) {
      out.push(key);
    }
  }
  return out;
}

/**
 * Builds `request` twice, from the cut and from the uncut extract, each into
 * its own store, and throws when they publish different objects.
 */
export async function assertCutChangesNothing(
  request: BuildRequest,
  deps: Omit<BuildDeps, "store">,
): Promise<void> {
  const cut = new MemoryStore();
  const uncut = new MemoryStore();
  await runBuild(request, { ...deps, store: cut }, () => {});
  // The same cached sources (feeds carry their fetch time into the version
  // id), but not the cached cuts.
  for (const [key, bytes] of cut.objects) {
    if (key.startsWith("sources/") && !key.startsWith("sources/osm-cut/")) {
      uncut.objects.set(key, bytes);
    }
  }
  await runBuild(
    request,
    { ...deps, store: uncut, tools: uncutTools(deps.tools) },
    () => {},
  );
  const diff = differences(cut, uncut);
  const published = [...cut.objects.keys()].filter((k) => k.startsWith("pm/"));
  if (published.length === 0) throw new Error("the build published nothing");
  if (diff.length > 0) {
    throw new Error(
      `the cut extract changed the build: ${diff.join(", ")}`,
    );
  }
}
