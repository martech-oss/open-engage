// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const { search } = vi.hoisted(() => ({
  search: vi.fn<(query: string) => Promise<Array<{ id: string; name: string }>>>(),
}));

vi.mock("@/features/companies/company-api", () => ({
  companiesQueryOptions: (query: string) => ({
    queryKey: ["companies", query],
    queryFn: () => search(query),
  }),
  companyQueryOptions: (id: string) => ({
    queryKey: ["company", id],
    queryFn: async () => ({ id, name: `Selected ${id}` }),
  }),
}));

import { CompanySelectField } from "./company-picker";

function Field({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <CompanySelectField name="company" emptyLabel="すべて" value={value} onChange={setValue} />
  );
}

function renderField(initial?: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Field {...(initial === undefined ? {} : { initial })} />
    </QueryClientProvider>,
  );
  return screen.getByRole("combobox", { name: "会社" });
}

const labels = (select: HTMLElement) =>
  within(select)
    .getAllByRole("option")
    .map((option) => option.textContent);

beforeEach(() => search.mockReset());

it("lists a small company set by name, without a search box", async () => {
  search.mockResolvedValue([
    { id: "b", name: "Beta" },
    { id: "a", name: "Alpha" },
  ]);
  const select = renderField();
  await waitFor(() => expect(labels(select)).toEqual(["すべて", "Alpha", "Beta"]));
  expect(screen.queryByRole("searchbox")).toBeNull();
});

it("searches on the server once a page is full and keeps the current selection", async () => {
  search.mockImplementation(async (query) =>
    query
      ? [{ id: "late", name: "Late Inc" }]
      : Array.from({ length: 200 }, (_, index) => ({ id: `c${index}`, name: `Company ${index}` })),
  );
  const user = userEvent.setup();
  const select = renderField("far");
  // The selected company is outside the first page but must stay selected.
  await waitFor(() =>
    expect(screen.getByRole("option", { selected: true }).textContent).toBe("Selected far"),
  );

  await user.type(await screen.findByRole("searchbox", { name: "会社を検索" }), "late");
  await waitFor(() => expect(labels(select)).toEqual(["すべて", "Selected far", "Late Inc"]));
  expect(search).toHaveBeenCalledTimes(2);

  await user.selectOptions(select, "late");
  expect(screen.getByRole("option", { selected: true }).textContent).toBe("Late Inc");
});
