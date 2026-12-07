import { useEffect, useState } from "react";
import type { Dataset, Portion } from "../api/types";
import { presetRange, type DatePreset } from "../lib/dateRange";

const PRESETS: Array<{ key: DatePreset; label: string }> = [
  { key: "today", label: "Today" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "all", label: "Clear" },
];

export function FilterBar({
  datasets,
  datasetId,
  onDataset,
  scope,
  onScope,
  portions,
  portionId,
  onPortion,
  query,
  onQuery,
  from,
  to,
  onDates,
  sort,
  onSort,
}: {
  datasets: Dataset[];
  datasetId: string | null;
  onDataset: (id: string) => void;
  scope: string;
  onScope: (scope: string) => void;
  portions: Portion[];
  portionId: string;
  onPortion: (id: string) => void;
  query: string;
  onQuery: (query: string) => void;
  from: string;
  to: string;
  onDates: (from: string, to: string) => void;
  sort: string;
  onSort: (sort: string) => void;
}) {
  const [search, setSearch] = useState(query);

  useEffect(() => {
    setSearch(query);
  }, [query]);

  return (
    <div className="filter-bar">
      {datasets.length > 1 && (
        <label className="field field--inline">
          <span>Dataset</span>
          <select value={datasetId ?? ""} onChange={(event) => onDataset(event.target.value)}>
            {datasets.map((dataset) => (
              <option key={dataset.id} value={dataset.id}>
                {dataset.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="segmented" role="group" aria-label="Scope">
        <button
          type="button"
          className={scope === "mine" ? "segmented__item segmented__item--active" : "segmented__item"}
          onClick={() => onScope("mine")}
        >
          My portions
        </button>
        <button
          type="button"
          className={scope === "all" ? "segmented__item segmented__item--active" : "segmented__item"}
          onClick={() => onScope("all")}
        >
          All dataset
        </button>
      </div>

      <label className="field field--inline">
        <span>Portion</span>
        <select value={portionId} onChange={(event) => onPortion(event.target.value)}>
          <option value="">All portions</option>
          {portions.map((portion) => {
            const total = portion.image_count ?? 0;
            const pending = portion.pending_count ?? 0;
            const done = Math.max(0, total - pending);
            const complete = total > 0 && pending === 0;
            return (
              <option key={portion.id} value={portion.id}>
                {complete ? "✓ " : ""}{portion.name} ({done}/{total})
              </option>
            );
          })}
        </select>
      </label>

      <form
        className="filter-bar__search"
        onSubmit={(event) => {
          event.preventDefault();
          onQuery(search.trim());
        }}
      >
        <input
          type="search"
          value={search}
          placeholder="Search filename…"
          aria-label="Search filename"
          onChange={(event) => setSearch(event.target.value)}
        />
        <button type="submit" className="button button--small">
          Search
        </button>
        {query && (
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={() => {
              setSearch("");
              onQuery("");
            }}
          >
            Clear
          </button>
        )}
      </form>

      <div className="date-filter">
        <span className="date-filter__label">Last modified</span>
        <div className="date-filter__presets">
          {PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              className="chip"
              onClick={() => {
                const range = presetRange(preset.key);
                onDates(range.from ?? "", range.to ?? "");
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <label className="field field--inline">
          <span>From</span>
          <input
            type="date"
            value={from}
            onChange={(event) => onDates(event.target.value, to)}
          />
        </label>
        <label className="field field--inline">
          <span>To</span>
          <input
            type="date"
            value={to}
            onChange={(event) => onDates(from, event.target.value)}
          />
        </label>
      </div>

      <label className="field field--inline">
        <span>Sort</span>
        <select value={sort} onChange={(event) => onSort(event.target.value)}>
          <option value="path">Path</option>
          <option value="updated">Last modified</option>
        </select>
      </label>
    </div>
  );
}
