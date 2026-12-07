import { useEffect, useState } from "react";
import { errorMessage } from "../api/client";
import {
  useAdminPortions,
  useAdminUsers,
  useDatasets,
  useRenamePortion,
  useSetPortionMembers,
} from "../api/queries";
import type { Portion, UserPublic } from "../api/types";
import { AppShell } from "../components/AppShell";
import { useToast } from "../components/Toast";

export function AdminPortionsPage() {
  const datasets = useDatasets();
  const [datasetId, setDatasetId] = useState<string | null>(null);
  const effectiveDatasetId = datasetId ?? datasets.data?.items[0]?.id ?? null;
  const portions = useAdminPortions(effectiveDatasetId);
  const users = useAdminUsers("");

  return (
    <AppShell>
      <div className="admin-page">
        <header className="page-header">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>Portions</h1>
          </div>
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
        </header>

        <section className="panel">
          <div className="panel__header">
            <h2>Portions</h2>
            <span className="muted">{portions.data?.items.length ?? 0} portions</span>
          </div>
          {portions.isLoading ? (
            <p className="muted">Loading portions…</p>
          ) : (portions.data?.items.length ?? 0) === 0 ? (
            <p className="muted">No portions yet. Import a dataset to create them.</p>
          ) : (
            <div className="portion-list">
              {(portions.data?.items ?? []).map((portion) => (
                <PortionCard
                  key={portion.id}
                  portion={portion}
                  users={users.data?.items ?? []}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}

function PortionCard({ portion, users }: { portion: Portion; users: UserPublic[] }) {
  const rename = useRenamePortion();
  const setMembers = useSetPortionMembers();
  const { pushToast } = useToast();
  const [name, setName] = useState(portion.name);
  const [selected, setSelected] = useState<string[]>(
    (portion.members ?? []).map((member) => member.id),
  );

  useEffect(() => {
    setName(portion.name);
    setSelected((portion.members ?? []).map((member) => member.id));
  }, [portion.name, portion.members]);

  async function handleRename() {
    if (name.trim() === portion.name) return;
    try {
      await rename.mutateAsync({ id: portion.id, name: name.trim() });
      pushToast("Portion renamed.", "success");
    } catch (caught) {
      pushToast(errorMessage(caught), "error");
    }
  }

  async function handleSaveMembers() {
    const hadMembers = (portion.members ?? []).length > 0;
    const same =
      selected.length === (portion.members ?? []).length &&
      selected.every((id) => (portion.members ?? []).some((m) => m.id === id));
    if (same) {
      pushToast("No assignment changes to save.", "info");
      return;
    }
    if (hadMembers) {
      const ok = window.confirm(
        "This portion already has assignments. Changing or removing assignments will affect reviewer access. Continue?",
      );
      if (!ok) return;
    }
    try {
      await setMembers.mutateAsync({ id: portion.id, userIds: selected });
      pushToast("Portion assignments saved.", "success");
    } catch (caught) {
      pushToast(errorMessage(caught), "error");
    }
  }

  function toggleMember(id: string) {
    setSelected((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  const total = portion.image_count ?? 0;
  const pending = portion.pending_count ?? 0;
  const done = Math.max(0, total - pending);
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const complete = total > 0 && pending === 0;

  return (
    <article className="portion-card">
      <div className="portion-card__head">
        <span className="pill">#{portion.ordinal + 1}</span>
        <input value={name} onChange={(event) => setName(event.target.value)} aria-label="Portion name" />
        <button
          type="button"
          className="button button--small"
          onClick={() => void handleRename()}
          disabled={rename.isPending || name.trim() === portion.name}
        >
          Rename
        </button>
        <span className="muted">
          {portion.image_count} images · {portion.start_index}–{portion.end_index}
        </span>
        <span className={`portion-progress ${complete ? "portion-progress--done" : ""}`} title={`${done}/${total} reviewed`}>
          <span className="portion-progress__mark" aria-hidden="true">{complete ? "✓" : "○"}</span>
          <span>{done}/{total} reviewed</span>
          <span className="muted">({percent}%)</span>
        </span>
      </div>
      <div className="portion-card__members">
        <span className="portion-card__label">Assigned reviewers</span>
        <div className="member-grid">
          {users.map((user) => (
            <label key={user.id} className="checkbox">
              <input
                type="checkbox"
                checked={selected.includes(user.id)}
                onChange={() => toggleMember(user.id)}
              />
              <span>
                {user.name} <span className="muted">({user.role})</span>
              </span>
            </label>
          ))}
          {users.length === 0 && <span className="muted">No users available.</span>}
        </div>
        <button
          type="button"
          className="button button--primary button--small"
          onClick={() => void handleSaveMembers()}
          disabled={setMembers.isPending}
        >
          Save assignments
        </button>
      </div>
    </article>
  );
}
