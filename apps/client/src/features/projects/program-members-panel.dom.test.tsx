// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { PROJECT_PROGRAM_TEMPLATES, type ProjectProgram } from "@openengage/core/projects";

const requested = vi.hoisted(() => [] as Array<{ query: string; offset: number }>);
vi.mock("./program-api", async (original) => ({
  ...(await original<object>()),
  projectMembersQueryOptions: (id: string, query: string, offset: number, status: string) => ({
    queryKey: ["members", id, query, offset, status],
    queryFn: async () => {
      requested.push({ query, offset });
      return { items: [], total: 0 };
    },
  }),
}));
vi.mock("@/lib/workspace-time", () => ({
  useWorkspaceFormatters: () => ({ formatDateTime: (value: string) => value }),
}));
import { ProgramMembersPanel } from "./program-members-panel";

it("searches once after typing stops", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProgramMembersPanel
        id="project"
        program={
          {
            publishedDefinition: PROJECT_PROGRAM_TEMPLATES.event,
            versions: [] as ProjectProgram["versions"],
          } as ProjectProgram
        }
        canManage={false}
      />
    </QueryClientProvider>,
  );
  await userEvent.type(screen.getByLabelText("参加者を検索"), "tanaka", { delay: 5 });

  await waitFor(() => expect(requested.at(-1)).toEqual({ query: "tanaka", offset: 0 }));
  expect(requested.map(({ query }) => query)).toEqual(["", "tanaka"]);
});
