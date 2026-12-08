import type { Stats, Status } from "../api/types";

const TABS: Array<{ key: Status | "all"; label: string }> = [
  { key: "pending", label: "Pending" },
  { key: "accepted", label: "Accepted" },
  { key: "rejected", label: "Rejected" },
  { key: "skipped", label: "Skipped" },
  { key: "all", label: "All" },
];

export function StatsBar({
  stats,
  status,
  onStatus,
}: {
  stats: Stats | undefined;
  status: string;
  onStatus: (status: string) => void;
}) {
  const total = stats?.total ?? 0;
  return (
    <div className="stats-bar">
      <div className="stats-bar__tabs" role="tablist" aria-label="Status filter">
        {TABS.map((tab) => {
          const count =
            tab.key === "all" ? stats?.total : stats ? stats[tab.key as Status] : undefined;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={status === tab.key}
              className={`stats-tab${status === tab.key ? " stats-tab--active" : ""}`}
              onClick={() => onStatus(tab.key)}
            >
              <span>{tab.label}</span>
              <strong>{count ?? "—"}</strong>
            </button>
          );
        })}
      </div>
      <div className="stats-bar__summary">
        <span>
          <strong>{stats?.reviewed ?? 0}</strong> reviewed of <strong>{total}</strong>
        </span>
        {stats && stats.pending === 0 && stats.skipped > 0 && (
          <button type="button" className="button button--small" onClick={() => onStatus("skipped")}>
            Review skipped
          </button>
        )}
        {stats && total > 0 && stats.pending === 0 && stats.skipped === 0 && (
          <span className="pill pill--done">All done</span>
        )}
      </div>
    </div>
  );
}
