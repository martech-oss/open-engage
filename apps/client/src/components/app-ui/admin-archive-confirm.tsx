import type { ComponentProps, ReactNode } from "react";

import { useWorkspaceCapability } from "@/lib/app-bootstrap";

import { ArchiveConfirm } from "./dialogs";

/** `ArchiveConfirm` for resources only workspace admins may archive; others do not see it. */
export function AdminArchiveConfirm(props: ComponentProps<typeof ArchiveConfirm>): ReactNode {
  return useWorkspaceCapability("manageWorkspace") ? <ArchiveConfirm {...props} /> : null;
}
