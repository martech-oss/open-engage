import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { FormInput, FormNativeSelect, FormSelectOption } from "@/components/app-ui";
import { companiesQueryOptions, companyQueryOptions } from "@/features/companies/company-api";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";

/** Length of a full page from `companiesQueryOptions`: more companies may exist. */
const FULL_PAGE = 200;

type CompanyChoice = { id: string; name: string };

/** The company behind an ID kept elsewhere (the URL, a form), which a search result may not hold. */
export function useSelectedCompany(companyId: string): CompanyChoice | undefined {
  const { queryKey, queryFn } = companyQueryOptions(companyId);
  return useQuery({ queryKey, queryFn: companyId ? queryFn : skipToken }).data;
}

/**
 * A company select backed by a server search, so the whole company list is
 * never loaded. The search box appears only when one page cannot hold them all.
 */
export function CompanySelectField({
  label = "会社",
  name,
  emptyLabel,
  value,
  onChange,
  excludeIds,
}: {
  label?: string;
  name: string;
  emptyLabel: string;
  value: string;
  onChange: (companyId: string) => void;
  excludeIds?: ReadonlySet<string>;
}): ReactNode {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  useDebouncedSearch({ value: draft.trim(), onCommit: setQuery });
  const result = useQuery({ ...companiesQueryOptions(query), placeholderData: keepPreviousData });
  const selected = useSelectedCompany(value);
  const found: CompanyChoice[] = result.data ?? [];
  const choices = found
    .filter((company) => !excludeIds?.has(company.id))
    .sort((left, right) => left.name.localeCompare(right.name, "ja"));
  if (selected && !choices.some((company) => company.id === selected.id)) choices.unshift(selected);
  const searchable = draft !== "" || query !== "" || found.length >= FULL_PAGE;

  return (
    <div className="grid gap-2">
      <FormNativeSelect
        label={label}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...(result.isError ? { description: "会社を読み込めませんでした。" } : {})}
      >
        <FormSelectOption value="">{emptyLabel}</FormSelectOption>
        {choices.map((company) => (
          <FormSelectOption key={company.id} value={company.id}>
            {company.name}
          </FormSelectOption>
        ))}
      </FormNativeSelect>
      {searchable ? (
        <FormInput
          label={`${label}を検索`}
          name={`${name}-search`}
          type="search"
          value={draft}
          placeholder="会社名またはドメイン"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
      ) : null}
    </div>
  );
}
