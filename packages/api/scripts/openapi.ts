// Prints the OpenAPI document to stdout. The package script redirects it to
// openapi.json: pnpm --filter @jetlag/api openapi
import { renderOpenApi } from "../src/openapi.ts";
import { contract, OPENAPI_INFO } from "../src/v1.ts";

console.log((await renderOpenApi(contract, OPENAPI_INFO)).trimEnd());
