"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  RefreshCw,
  Search,
} from "lucide-react";
import {
  Button,
  EmptyState,
  ErrorState,
  Skeleton,
} from "@/components/ui/enterprise";

// =============================================================================
// §12 Standardized Enterprise DataTable Architecture
// =============================================================================

export interface DataColumn<T> {
  key: string;
  header: string;
  render: (row: T, index: number) => ReactNode;
  sortable?: boolean;
  sortAccessor?: (row: T) => string | number;
  sortValue?: (row: T) => string | number;
  defaultHidden?: boolean;
  align?: "start" | "center" | "end";
  className?: string;
}

export function DataTable<T>({
  columns,
  rows,
  data,
  rowKey,
  loading = false,
  error = null,
  onRetry,
  onRefresh,
  searchValue,
  onSearchChange,
  searchFn,
  searchPlaceholder,
  filters,
  toolbarActions,
  selectable = false,
  selectedIds,
  selectedKeys,
  onSelectionChange,
  onSelectedKeysChange,
  bulkActions,
  emptyTitle,
  emptyDescription,
  emptyAction,
  page,
  pageSize = 25,
  total,
  totalCount: totalCountProp,
  onPageChange,
  onPageSizeChange: _onPageSizeChange,
  clientPaginate = false,
}: {
  columns: DataColumn<T>[];
  rows?: T[];
  data?: T[];
  rowKey: (row: T, index: number) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onRefresh?: () => void;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchFn?: (row: T, query: string) => boolean;
  searchPlaceholder?: string;
  filters?: ReactNode;
  toolbarActions?: ReactNode;
  selectable?: boolean;
  selectedIds?: string[];
  selectedKeys?: string[];
  onSelectionChange?: (ids: string[]) => void;
  onSelectedKeysChange?: (ids: string[]) => void;
  bulkActions?: ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  page?: number;
  pageSize?: number;
  total?: number;
  totalCount?: number;
  onPageChange?: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
  clientPaginate?: boolean;
}) {
  const tCommon = useTranslations("common");
  const sourceRows = useMemo(() => data ?? rows ?? [], [data, rows]);

  const [localSearch, setLocalSearch] = useState("");
  const effectiveSearch = searchValue ?? localSearch;
  const handleSearch = onSearchChange ?? (searchFn ? setLocalSearch : undefined);

  const activeSelectedIds = selectedKeys ?? selectedIds ?? [];
  const handleSelection = onSelectedKeysChange ?? onSelectionChange;

  const [hiddenCols, setHiddenCols] = useState<string[]>(() =>
    columns.filter((c) => c.defaultHidden).map((c) => c.key),
  );
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [localPage, setLocalPage] = useState(1);

  useEffect(() => {
    setLocalPage(1);
  }, [sourceRows.length, effectiveSearch]);

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols.includes(c.key)),
    [columns, hiddenCols],
  );

  const filteredRows = useMemo(() => {
    if (!searchFn || !effectiveSearch.trim()) return sourceRows;
    const q = effectiveSearch.trim().toLowerCase();
    return sourceRows.filter((row) => searchFn(row, q));
  }, [sourceRows, searchFn, effectiveSearch]);

  const sortedRows = useMemo(() => {
    if (!sortKey) return filteredRows;
    const col = columns.find((c) => c.key === sortKey);
    const getter = col?.sortAccessor ?? col?.sortValue;
    if (!getter) return filteredRows;
    const copy = [...filteredRows];
    copy.sort((a, b) => {
      const va = getter(a);
      const vb = getter(b);
      if (va < vb) return sortDir === "asc" ? -1 : 1;
      if (va > vb) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return copy;
  }, [filteredRows, sortKey, sortDir, columns]);

  const activePage = page ?? localPage;
  const totalCount = totalCountProp ?? total ?? sortedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const displayRows = useMemo(() => {
    if (!clientPaginate) return sortedRows;
    const start = (activePage - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, clientPaginate, activePage, pageSize]);

  const allVisibleSelected =
    selectable &&
    displayRows.length > 0 &&
    displayRows.every((r, idx) => activeSelectedIds.includes(rowKey(r, idx)));

  const toggleAllVisible = () => {
    if (!handleSelection) return;
    const pageKeys = displayRows.map((r, idx) => rowKey(r, idx));
    if (allVisibleSelected) {
      handleSelection(
        activeSelectedIds.filter((id) => !pageKeys.includes(id)),
      );
    } else {
      handleSelection([...new Set([...activeSelectedIds, ...pageKeys])]);
    }
  };

  const hasToolbar =
    Boolean(handleSearch) ||
    Boolean(filters) ||
    Boolean(toolbarActions) ||
    Boolean(onRefresh) ||
    columns.length > 3;

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden min-w-0">
      {hasToolbar && (
        <div className="p-3.5 border-b border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            {handleSearch && (
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute top-2.5 start-3 pointer-events-none" />
                <input
                  type="search"
                  value={effectiveSearch}
                  onChange={(e) => handleSearch(e.target.value)}
                  placeholder={searchPlaceholder ?? tCommon("searchPlaceholder")}
                  className="w-full h-9 ps-9 pe-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            )}
            {filters}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeSelectedIds.length > 0 && bulkActions && (
              <div className="flex items-center gap-2 pe-2 border-e border-slate-200">
                <span className="text-xs font-semibold text-emerald-800">
                  {tCommon("selectedCount", {
                    count: activeSelectedIds.length,
                  })}
                </span>
                {bulkActions}
              </div>
            )}

            {columns.length > 3 && (
              <div className="relative">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setColMenuOpen((v) => !v)}
                >
                  <Columns3 className="w-4 h-4" />
                  <span className="hidden sm:inline">{tCommon("columns")}</span>
                </Button>
                {colMenuOpen && (
                  <div className="absolute end-0 mt-1 w-52 bg-white border border-slate-200 rounded-xl shadow-lg p-2 z-30 space-y-1">
                    {columns.map((c) => {
                      const checked = !hiddenCols.includes(c.key);
                      return (
                        <label
                          key={c.key}
                          className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-slate-50 text-sm cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={checked && visibleColumns.length <= 2}
                            onChange={(e) => {
                              setHiddenCols((prev) =>
                                e.target.checked
                                  ? prev.filter((k) => k !== c.key)
                                  : [...prev, c.key],
                              );
                            }}
                          />
                          <span className="truncate">{c.header}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {onRefresh && (
              <Button
                variant="outline"
                size="sm"
                onClick={onRefresh}
                aria-label={tCommon("refresh")}
              >
                <RefreshCw
                  className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
                />
              </Button>
            )}

            {toolbarActions}
          </div>
        </div>
      )}

      {error ? (
        <div className="p-6">
          <ErrorState message={error} onRetry={onRetry ?? onRefresh} />
        </div>
      ) : loading && sourceRows.length === 0 ? (
        <div className="p-4 space-y-2.5">
          {Array.from({ length: 5 }).map((_, idx) => (
            <Skeleton key={idx} className="h-10 w-full" />
          ))}
        </div>
      ) : displayRows.length === 0 ? (
        <div className="p-6">
          <EmptyState
            title={emptyTitle ?? tCommon("noResultsTitle")}
            description={emptyDescription ?? tCommon("noResultsDescription")}
            action={emptyAction}
          />
        </div>
      ) : (
        <div className="w-full overflow-x-auto overscroll-x-contain enterprise-scroll">
          <table className="w-full text-sm border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                {selectable && (
                  <th className="py-3 px-3.5 w-10 text-start">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                    />
                  </th>
                )}
                {visibleColumns.map((col) => {
                  const alignCls =
                    col.align === "end"
                      ? "text-end"
                      : col.align === "center"
                        ? "text-center"
                        : "text-start";
                  const sortable = Boolean(
                    col.sortable && (col.sortAccessor ?? col.sortValue),
                  );
                  return (
                    <th
                      key={col.key}
                      className={`py-3 px-3.5 font-semibold whitespace-nowrap ${alignCls} ${col.className ?? ""}`}
                    >
                      {sortable ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (sortKey === col.key) {
                              setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                            } else {
                              setSortKey(col.key);
                              setSortDir("asc");
                            }
                          }}
                          className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                        >
                          <span>{col.header}</span>
                          {sortKey === col.key ? (
                            sortDir === "asc" ? (
                              <ArrowUp className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3.5 h-3.5 opacity-45" />
                          )}
                        </button>
                      ) : (
                        col.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayRows.map((row, rowIdx) => {
                const key = rowKey(row, rowIdx);
                const checked = selectable && activeSelectedIds.includes(key);
                return (
                  <tr
                    key={key}
                    className={`transition-colors ${
                      checked ? "bg-emerald-50/50" : "hover:bg-slate-50/70"
                    }`}
                  >
                    {selectable && (
                      <td className="py-3 px-3.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (!handleSelection) return;
                            handleSelection(
                              e.target.checked
                                ? [...activeSelectedIds, key]
                                : activeSelectedIds.filter((id) => id !== key),
                            );
                          }}
                        />
                      </td>
                    )}
                    {visibleColumns.map((col) => {
                      const alignCls =
                        col.align === "end"
                          ? "text-end"
                          : col.align === "center"
                            ? "text-center"
                            : "text-start";
                      return (
                        <td
                          key={col.key}
                          className={`py-3 px-3.5 align-middle text-slate-800 ${alignCls} ${col.className ?? ""}`}
                        >
                          {col.render(row, rowIdx)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {(onPageChange || (clientPaginate && totalPages > 1)) &&
        totalCount > 0 && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              {tCommon("showingRange", {
                from: Math.min(totalCount, (activePage - 1) * pageSize + 1),
                to: Math.min(totalCount, activePage * pageSize),
                total: totalCount,
              })}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={activePage <= 1}
                onClick={() => {
                  const next = activePage - 1;
                  if (onPageChange) onPageChange(next);
                  else setLocalPage(next);
                }}
              >
                {tCommon("previous")}
              </Button>
              <span className="font-medium px-1 tabular-nums">
                {tCommon("pageOf", { page: activePage, totalPages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={activePage >= totalPages}
                onClick={() => {
                  const next = activePage + 1;
                  if (onPageChange) onPageChange(next);
                  else setLocalPage(next);
                }}
              >
                {tCommon("next")}
              </Button>
            </div>
          </div>
        )}
    </div>
  );
}
