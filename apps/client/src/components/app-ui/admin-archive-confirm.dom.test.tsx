// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AdminArchiveConfirm } from "./admin-archive-confirm";

const doubles = vi.hoisted(() => ({ capabilities: new Set<string>() }));
vi.mock("@/lib/app-bootstrap", () => ({
  useWorkspaceCapability: (capability: string) => doubles.capabilities.has(capability),
}));

afterEach(cleanup);

it("shows the archive action only to workspace admins", () => {
  doubles.capabilities = new Set(["manageMarketing"]);
  const { rerender } = render(<AdminArchiveConfirm label="Page" onConfirm={() => {}} />);
  expect(screen.queryByRole("button")).toBeNull();
  doubles.capabilities = new Set(["manageMarketing", "manageWorkspace"]);
  rerender(<AdminArchiveConfirm label="Page" onConfirm={() => {}} />);
  expect(screen.getByRole("button")).toBeTruthy();
});
