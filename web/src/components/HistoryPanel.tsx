import { useState } from "react";
import { useLabelEvents, useReviewEvents } from "../api/queries";
import { formatTimestamp } from "../lib/dateRange";

export function HistoryPanel({ imageId }: { imageId: string | null }) {
  const [tab, setTab] = useState<"review" | "labels">("review");
  const review = useReviewEvents(imageId);
  const labels = useLabelEvents(imageId);

  return (
    <section className="panel history">
      <div className="panel__header">
        <h2>History</h2>
        <div className="tabs tabs--small">
          <button
            type="button"
            className={tab === "review" ? "tab tab--active" : "tab"}
            onClick={() => setTab("review")}
          >
            Review
          </button>
          <button
            type="button"
            className={tab === "labels" ? "tab tab--active" : "tab"}
            onClick={() => setTab("labels")}
          >
            Labels
          </button>
        </div>
      </div>

      {tab === "review" ? (
        <HistoryList
          loading={review.isLoading}
          empty="No review events yet."
          items={(review.data?.items ?? []).map((event) => ({
            id: event.id,
            title: `${event.from_status} → ${event.to_status}`,
            user: event.user_name ?? event.user_email ?? "Unknown",
            at: event.created_at,
            note: event.note,
          }))}
        />
      ) : (
        <HistoryList
          loading={labels.isLoading}
          empty="No label events yet."
          items={(labels.data?.items ?? []).map((event) => ({
            id: event.id,
            title: `${event.action} · ${event.box_count_before} → ${event.box_count_after} boxes · v${event.from_labels_version} → v${event.to_labels_version}`,
            user: event.user_name ?? event.user_email ?? "Unknown",
            at: event.created_at,
          }))}
        />
      )}
    </section>
  );
}

function HistoryList({
  loading,
  empty,
  items,
}: {
  loading: boolean;
  empty: string;
  items: Array<{ id: string; title: string; user: string; at: string; note?: string | null }>;
}) {
  if (loading) return <p className="muted">Loading history…</p>;
  if (items.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="history__list">
      {items.map((item) => (
        <li key={item.id}>
          <span className="history__title">{item.title}</span>
          <span className="history__meta">
            {item.user} · {formatTimestamp(item.at)}
          </span>
          {item.note && <span className="history__note">{item.note}</span>}
        </li>
      ))}
    </ul>
  );
}
