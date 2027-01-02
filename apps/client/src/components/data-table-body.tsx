import type { ReactTable, RowData } from "@tanstack/react-table";
import type { ReactNode } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { TableBody, TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

import type { DataTableFeatures } from "./data-table-features";
import { findDataTableColumn, type DataTableColumn } from "./data-table-types";

export function DataTableBody<T extends RowData>({
  table,
  columns,
  loading,
  stale,
  skeletonRowCount,
  compact,
  showColumnVisibility,
  onRowClick,
}: {
  table: ReactTable<DataTableFeatures, T>;
  columns: DataTableColumn<T>[];
  loading: boolean;
  stale: boolean;
  skeletonRowCount: number;
  compact: boolean;
  showColumnVisibility: boolean;
  onRowClick?: (row: T) => void;
}): ReactNode {
  if (loading) {
    return (
      <TableBody>
        {Array.from({ length: skeletonRowCount }).map((_, index) => (
          <TableRow key={index}>
            {table.getVisibleLeafColumns().map((tableColumn) => (
              <TableCell
                key={tableColumn.id}
                className={findDataTableColumn(columns, tableColumn.id)?.cellClassName}
              >
                <Skeleton className="h-5 w-full max-w-40" />
              </TableCell>
            ))}
            {showColumnVisibility ? <TableCell className={cn(compact && "py-0")} /> : null}
          </TableRow>
        ))}
      </TableBody>
    );
  }
  return (
    <TableBody
      inert={stale}
      aria-busy={stale}
      className={cn("transition-opacity", stale && "opacity-50")}
    >
      {table.getRowModel().rows.map((row) => (
        <TableRow
          key={row.id}
          className={cn(
            compact && "h-10 border-row-border",
            onRowClick &&
              "cursor-pointer focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
          )}
          onClick={
            onRowClick
              ? (event) => {
                  const target = event.target as HTMLElement;
                  if (
                    !target.closest(
                      "button, a, input, select, textarea, [role=button], [role=checkbox], [role=switch]",
                    )
                  )
                    onRowClick(row.original);
                }
              : undefined
          }
          onKeyDown={
            onRowClick
              ? (event) => {
                  if (event.target === event.currentTarget && event.key === "Enter")
                    onRowClick(row.original);
                }
              : undefined
          }
          tabIndex={onRowClick ? 0 : undefined}
        >
          {/* Calls the renderer instead of mounting it as a component: its identity changes on
              every page render, which would remount each cell and drop an input's focus. */}
          {table.getVisibleLeafColumns().map(({ id }) => {
            const column = findDataTableColumn(columns, id);
            return (
              <TableCell key={id} className={cn(compact && "py-0", column?.cellClassName)}>
                {column?.cell(row.original)}
              </TableCell>
            );
          })}
          {showColumnVisibility ? <TableCell className={cn(compact && "py-0")} /> : null}
        </TableRow>
      ))}
    </TableBody>
  );
}
