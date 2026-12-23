// Prints the build request for `inputs.json` (the Monaco fixture map), with
// the input hash the pipeline checks. Used by `build.sh`.
//   deno run --allow-read make-request.ts [inputs.json]
import { BuildInputs, makeBuildRequest } from "@jetlag/maps-protocol";

const path = Deno.args[0] ?? new URL("inputs.json", import.meta.url).pathname;
const inputs = BuildInputs.parse(JSON.parse(await Deno.readTextFile(path)));
console.log(JSON.stringify(await makeBuildRequest("fixture-monaco", inputs)));
