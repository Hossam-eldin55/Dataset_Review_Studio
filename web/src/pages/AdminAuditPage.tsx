import { useMemo, useState } from "react";
import { buildQuery } from "../api/client";
import { useAdminAudit, useAdminUsers, useDatasets } from "../api/queries";
import type { Status } from "../api/types";
import { AppShell } from "../components/AppShell";
import { formatTimestamp, fromBoundary, toBoundary } from "../lib/dateRange";

const STATUSES: Array<Status | "all"> = ["all", "pending", "accepted", "rejected", "skipped"];

export function AdminAuditPage() {
  const datasets = useDatasets();
  const users = useAdminUsers("");
  const [datasetId, setDatasetId] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("all");
  const [userId, setUserId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const effectiveDatasetId = datasetId ?? datasets.data?.items[0]?.id ?? null;
  const params = useMemo(
    () => ({
      datasetId: effectiveDatasetId,
      status,
      userId,
      from: fromBoundary(from || null),
      to: toBoundary(to || null),
    }),
    [effectiveDatasetId, status, userId, from, to],
  );
  const audit = useAdminAudit(params);
  const items = audit.data?.pages.flatMap((page) => page.items) ?? [];

  const csvHref = `/api/admin/export/audit.csv?${buildQuery({
    dataset_id: effectiveDatasetId,
    status,
    user_id: userId || null,
    from: params.from,
    to: params.to,
  })}`;

  return (
    <AppShell>
      <div className="admin-page">
        <header className="page-header">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>Audit</h1>
          </div>
          <a className="button button--primary" href={csvHref}>
            Download CSV
          </a>
        </header>

        <section className="panel">
          <div className="filter-bar filter-bar--compact">
            {datasets.data && datasets.data.items.length > 1 && (
              <label className="field field--inline">
                <span>Dataset</span>
                <select
                  value={effectiveDatasetId ?? ""}
                  onChange={(event) => setDatasetId(event.target.value)}
                >
                  {datasets.data.items.map((dataset) => (
                    <option key={dataset.id} value={dataset.id}>
                      {dataset.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field field--inline">
              <span>Status</span>
              <select value={status} onChange={(event) => setStatus(event.target.value)}>
                {STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label className="field field--inline">
              <span>User</span>
              <select value={userId} onChange={(event) => setUserId(event.target.value)}>
                <option value="">All users</option>
                {(users.data?.items ?? []).map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.name} ({user.email})
                  </option>
                ))}
              </select>
            </label>
            <label className="field field--inline">
              <span>From</span>
              <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label className="field field--inline">
              <span>To</span>
              <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
            </label>
          </div>

          {audit.isLoading ? (
            <p className="muted">Loading audit events…</p>
          ) : items.length === 0 ? (
            <p className="muted">No review events match these filters.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Image</th>
                  <th>Transition</th>
                  <th>User</th>
                  <th>Portion</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>{formatTimestamp(item.created_at)}</td>
                    <td className="table__truncate" title={item.image_key}>
                      {item.image_key}
                    </td>
                    <td>
                      <span className="muted">{item.from_status}</span> →{" "}
                      <strong>{item.to_status}</strong>
                    </td>
                    <td>{item.user_name ?? item.user_email ?? "Unknown"}</td>
                    <td>{item.portion_name ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {audit.hasNextPage && (
            <button
              type="button"
              className="button button--ghost button--block"
              onClick={() => void audit.fetchNextPage()}
              disabled={audit.isFetchingNextPage}
            >
              {audit.isFetchingNextPage ? "Loading…" : "Load more"}
            </button>
          )}
        </section>
      </div>
    </AppShell>
  );
}
