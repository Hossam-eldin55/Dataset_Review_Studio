import { useToast } from "./Toast";

export function LabelConflictDialog({
  open,
  draftJson,
  latestVersion,
  onReload,
  onClose,
}: {
  open: boolean;
  draftJson: unknown;
  latestVersion?: number;
  onReload: () => void;
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  if (!open) return null;

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(draftJson, null, 2));
      pushToast("Draft labels copied to the clipboard.", "success");
    } catch {
      pushToast("Could not copy to the clipboard.", "error");
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="label-conflict-title">
      <div className="modal">
        <h2 id="label-conflict-title">Label version conflict</h2>
        <p>
          This image was updated by another user
          {latestVersion !== undefined ? ` (now version ${latestVersion})` : ""}. Your draft was
          not saved.
        </p>
        <p className="muted">Reload the latest labels, or copy your draft JSON before reloading.</p>
        <div className="modal__actions">
          <button type="button" className="button button--ghost" onClick={copyDraft}>
            Copy draft JSON
          </button>
          <button type="button" className="button button--ghost" onClick={onClose}>
            Keep editing
          </button>
          <button type="button" className="button button--primary" onClick={onReload}>
            Reload latest
          </button>
        </div>
      </div>
    </div>
  );
}
