// Prints the bridge JSON Schema to stdout. The package script redirects it to
// schema/bridge.schema.json: pnpm --filter @jetlag/bridge schema
import { renderBridgeJsonSchema } from "../src/schema.ts";

console.log(renderBridgeJsonSchema().trimEnd());
