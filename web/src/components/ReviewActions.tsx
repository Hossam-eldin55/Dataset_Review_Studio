import type { Status } from "../api/types";

export function ReviewActions({
  status,
  canEdit,
  pending,
  onAction,
}: {
  status: Status;
  canEdit: boolean;
  pending: boolean;
  onAction: (status: Status) => void;
}) {
  const skipped = status === "skipped";
  return (
    <div className="review-actions">
      <div className="review-actions__buttons">
        <button
          type="button"
          className="button button--accept"
          disabled={!canEdit || pending || skipped}
          onClick={() => onAction("accepted")}
        >
          Accept <kbd>→</kbd>
        </button>
        <button
          type="button"
          className="button button--reject"
          disabled={!canEdit || pending || skipped}
          onClick={() => onAction("rejected")}
        >
          Reject <kbd>←</kbd>
        </button>
        <button
          type="button"
          className="button button--skip"
          disabled={!canEdit || pending}
          onClick={() => onAction("skipped")}
        >
          Skip <kbd>S</kbd>
        </button>
        {skipped && (
          <button
            type="button"
            className="button button--pending"
            disabled={!canEdit || pending}
            onClick={() => onAction("pending")}
          >
            Return to pending <kbd>P</kbd>
          </button>
        )}
      </div>
      <p className="review-actions__hint">
        Shortcuts: <kbd>→</kbd> accept · <kbd>←</kbd> reject · <kbd>S</kbd> skip
        {skipped ? " · P return to pending" : ""} · <kbd>↑</kbd>/<kbd>↓</kbd> navigate ·{" "}
        <kbd>Ctrl/⌘+S</kbd> save labels
      </p>
    </div>
  );
}
