import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { inputSchemaOf, projectsContract } from "@openengage/orpc";

import { registerRpcTool } from "../rpc-tool";
import type { McpToolContext } from "../types";

export function registerProjectVariableTools(server: McpServer, context: McpToolContext): void {
  const api = context.rpc.projects;
  const contract = projectsContract;
  const read = { readOnly: true };

  registerRpcTool(
    server,
    "list_project_variables",
    "Read variable definitions and effective values. Omit projectId or use null for workspace scope.",
    inputSchemaOf(contract.variablesList),
    api.variablesList,
    read,
  );
  registerRpcTool(
    server,
    "save_project_variable",
    "Create or update a typed variable using expectedRevision (0 for creation). Published resources adopt changes only when republished.",
    inputSchemaOf(contract.variablesSave),
    api.variablesSave,
  );
  registerRpcTool(
    server,
    "delete_project_variable",
    "Delete a variable in the selected scope using its expectedRevision.",
    inputSchemaOf(contract.variablesDelete),
    api.variablesDelete,
    { destructive: true },
  );
  registerRpcTool(
    server,
    "get_project_variable_uses",
    "List resources using variables in the selected scope, optionally filtered by key.",
    inputSchemaOf(contract.variablesUses),
    api.variablesUses,
    read,
  );
  registerRpcTool(
    server,
    "preview_project_variable_impact",
    "Preview the uses, value changes and republication needs for a proposed variable write or removal.",
    inputSchemaOf(contract.variablesImpact),
    api.variablesImpact,
    read,
  );
}
