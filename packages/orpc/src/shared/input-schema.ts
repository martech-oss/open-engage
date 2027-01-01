import type { AnySchema, ErrorMap, ProcedureContract } from "@orpc/contract";

/** The input schema of a procedure, typed as the contract declared it. */
export function inputSchemaOf<TInput extends AnySchema>(
  procedure: ProcedureContract<TInput, AnySchema, ErrorMap>,
): TInput {
  const [schema, ...others] = procedure["~orpc"].inputSchemas ?? [];
  if (!schema || others.length > 0) {
    throw new Error("The procedure must declare exactly one input schema");
  }
  return schema as TInput;
}
