// Native code generation from the bridge JSON Schema (CLI-03 exports it,
// NAT-02 turns it into Swift and Kotlin types). `main.ts` is the command line.
import { emitKotlin } from "./kotlin.ts";
import { buildModel } from "./model.ts";
import type { Json } from "./model.ts";
import { emitSwift } from "./swift.ts";

export { SchemaError } from "./model.ts";

export interface GeneratedFiles {
  readonly swift: string;
  readonly kotlin: string;
}

/** Swift and Kotlin source for the schema text. Deterministic. */
export function generateBridgeTypes(schemaText: string): GeneratedFiles {
  const model = buildModel(JSON.parse(schemaText) as Json);
  return { swift: emitSwift(model), kotlin: emitKotlin(model) };
}
