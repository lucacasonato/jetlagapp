// OpenAPI 3.1 generation from the contract (05 §4.1, §2.6.2). The document
// describes the wire format: Instants are `format: date-time`, Durations
// `format: duration`, zoned values carry `x-format: rfc9557`.
import type { AnyContractRouter, AnySchema, OpenAPI } from "@orpc/contract";
import {
  type ConditionalSchemaConverter,
  type JSONSchema,
  OpenAPIGenerator,
} from "@orpc/openapi";
import { zZoned } from "@jetlag/time";
import { z } from "zod";
import { listRoutes, type RouteMeta, zodSchemaOf } from "./contract.ts";
import { zProblem } from "./problems.ts";

/** Path of the `Idempotency-Key` header parameter in `components.parameters`. */
const IDEMPOTENCY_PARAM = "#/components/parameters/IdempotencyKey";
const PROBLEM_SCHEMA = "#/components/schemas/Problem";
const PROBLEM_CONTENT_TYPE = "application/problem+json";

function zodToJsonSchema(schema: z.ZodType): JSONSchema {
  const json = z.toJSONSchema(schema, {
    target: "draft-2020-12",
    // Requests are decoded from the wire form and responses are encoded back
    // to it, so the documented side is always the codec's input.
    io: "input",
    unrepresentable: "any",
    override(ctx) {
      const json = ctx.jsonSchema;
      if (ctx.zodSchema === zZoned._zod.def.in) {
        delete json.pattern;
        json["x-format"] = "rfc9557";
      }
      // The format says it already. The generated patterns are long.
      if (json.format === "date-time" || json.format === "duration") {
        delete json.pattern;
      }
      // Zod adds the safe integer range to every `.int()`.
      if (json.minimum === Number.MIN_SAFE_INTEGER) delete json.minimum;
      if (json.maximum === Number.MAX_SAFE_INTEGER) delete json.maximum;
    },
  }) as Record<string, unknown>;
  delete json["$schema"];
  return json as JSONSchema;
}

class WireSchemaConverter implements ConditionalSchemaConverter {
  condition(schema: AnySchema | undefined): boolean {
    return zodSchemaOf(schema) !== undefined;
  }

  convert(schema: AnySchema | undefined): [boolean, JSONSchema] {
    const zod = zodSchemaOf(schema);
    if (zod === undefined) return [false, {}];
    return [!zod.isOptional(), zodToJsonSchema(zod)];
  }
}

type Operation = OpenAPI.OperationObject;

const READ_ONLY = new Set(["GET", "HEAD", "OPTIONS"]);

function problemResponse(description: string): OpenAPI.ResponseObject {
  return {
    description,
    content: { [PROBLEM_CONTENT_TYPE]: { schema: { $ref: PROBLEM_SCHEMA } } },
  };
}

export interface OpenApiInfo {
  title: string;
  version: string;
}

/** Builds the OpenAPI document for a contract. Output is deterministic. */
export async function generateOpenApi(
  contract: AnyContractRouter,
  info: OpenApiInfo,
): Promise<OpenAPI.Document> {
  const generator = new OpenAPIGenerator({
    schemaConverters: [new WireSchemaConverter()],
  });
  const doc = await generator.generate(contract, {
    info,
    customErrorResponseBodySchema: () => ({ $ref: PROBLEM_SCHEMA }),
  });

  const routes = new Map(
    listRoutes(contract).map((r) => [`${r.method} ${r.httpPath}`, r]),
  );

  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const [method, operation] of Object.entries(item ?? {})) {
      const op = operation as Operation;
      if (typeof op !== "object" || !("responses" in op)) continue;
      const route = routes.get(`${method.toUpperCase()} ${path}`);
      const policy = route?.policy;

      // Errors are problem documents, never oRPC's default error shape.
      op.responses ??= {};
      for (const [status, response] of Object.entries(op.responses)) {
        if (Number(status) >= 400 && !("$ref" in response)) {
          const description = response.description ?? "Problem";
          op.responses[status] = problemResponse(description);
        }
      }
      op.responses["default"] = problemResponse("Problem");
      op.responses["422"] ??= problemResponse("Validation failed");

      if (policy !== undefined) {
        (op as Record<string, unknown>)["x-policy"] = policy;
        op.security = policy.kind === "public" ? [] : [{ bearer: [] }];
        if (policy.kind !== "public") {
          op.responses["401"] ??= problemResponse("Not authenticated");
          op.responses["403"] ??= problemResponse("Not allowed");
        }
      }

      const meta = route?.procedure["~orpc"].meta as RouteMeta | undefined;
      if (meta?.nullAs204 === true) {
        op.responses["204"] ??= { description: "Nothing to offer" };
      }

      if (!READ_ONLY.has(method.toUpperCase())) {
        op.parameters = [
          ...(op.parameters ?? []),
          { $ref: IDEMPOTENCY_PARAM },
        ];
        op.responses["409"] ??= problemResponse("Request in progress");
      }

      op.responses = Object.fromEntries(
        Object.entries(op.responses).sort(([a], [b]) =>
          a.localeCompare(b, "en")
        ),
      );
    }
  }

  doc.components ??= {};
  doc.components.schemas = {
    ...doc.components.schemas,
    Problem: zodToJsonSchema(zProblem) as OpenAPI.SchemaObject,
  };
  doc.components.parameters = {
    ...doc.components.parameters,
    IdempotencyKey: {
      name: "Idempotency-Key",
      in: "header",
      required: true,
      description:
        "A UUIDv7 chosen by the client. A retry of the same request uses the same key.",
      schema: { type: "string", format: "uuid" },
    },
  };
  doc.components.securitySchemes = {
    bearer: { type: "http", scheme: "bearer" },
  };
  return doc;
}

/** The text of `openapi.json`. */
export async function renderOpenApi(
  contract: AnyContractRouter,
  info: OpenApiInfo,
): Promise<string> {
  return JSON.stringify(await generateOpenApi(contract, info), null, 2) + "\n";
}
