import type { WorkspaceCapabilities } from "@openengage/core/workspaces";

export function assetPermissions(capabilities: WorkspaceCapabilities): {
  canWrite: boolean;
  /** Archive, restore and delete. */
  canDelete: boolean;
} {
  return {
    canWrite: capabilities.manageMarketing,
    canDelete: capabilities.manageWorkspace,
  };
}
