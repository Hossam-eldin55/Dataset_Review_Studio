import { useState } from "react";
import type { ImageListItem, Status } from "../api/types";
import { formatTimestamp } from "../lib/dateRange";

const STATUS_LABEL: Record<Status, string> = {
  pending: "Pending",
  accepted: "Accepted",
  rejected: "Rejected",
  skipped: "Skipped",
};

function Thumbnail({ item }: { item: ImageListItem }) {
  const [failed, setFailed] = useState(false);
  if (!item.thumb_url || failed) {
    return (
      <span className="thumb thumb--fallback" aria-hidden="true">
        {item.filename.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      className="thumb"
      src={item.thumb_url}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

export function ImageList({
  items,
  selectedId,
  onSelect,
  loading,
  hasNextPage,
  loadingMore,
  onLoadMore,
}: {
  items: ImageListItem[];
  selectedId: string | null;
  onSelect: (item: ImageListItem) => void;
  loading: boolean;
  hasNextPage: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  if (loading) return <p className="muted list-empty">Loading images…</p>;
  if (items.length === 0) {
    return <p className="muted list-empty">No images match the current filters.</p>;
  }

  return (
    <div className="image-list">
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className={`image-row${item.id === selectedId ? " image-row--active" : ""}`}
              onClick={() => onSelect(item)}
            >
              <Thumbnail item={item} />
              <span className="image-row__body">
                <span className="image-row__name" title={item.image_key}>
                  {item.filename}
                </span>
                <span className="image-row__meta">
                  <span className={`badge badge--${item.status}`}>{STATUS_LABEL[item.status]}</span>
                  <span>{item.portion_name ?? "No portion"}</span>
                </span>
                <span className="image-row__meta">
                  <span>Updated {formatTimestamp(item.updated_at)}</span>
                  {item.labels_edited_at && <span className="pill pill--edited">labels edited</span>}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {hasNextPage && (
        <button
          type="button"
          className="button button--ghost button--block"
          onClick={onLoadMore}
          disabled={loadingMore}
        >
          {loadingMore ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}
