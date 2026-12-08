import type { Category, ImageDetail, NormalizedBox, NormalizedLabels } from "../api/types";
import { boxToRect, categoryColor, clamp } from "../lib/labels";

export function LabelInspector({
  image,
  labels,
  selectedBoxId,
  onSelectBox,
  onChange,
  activeCategoryId,
  onActiveCategory,
  dirty,
  saving,
  readOnly,
  onSave,
  onReset,
}: {
  image: ImageDetail;
  labels: NormalizedLabels;
  selectedBoxId: string | null;
  onSelectBox: (id: string | null) => void;
  onChange: (labels: NormalizedLabels) => void;
  activeCategoryId: number;
  onActiveCategory: (id: number) => void;
  dirty: boolean;
  saving: boolean;
  readOnly: boolean;
  onSave: () => void;
  onReset: () => void;
}) {
  const categories: Category[] = image.categories;
  const selected = labels.boxes.find((box) => box.id === selectedBoxId) ?? null;

  function updateSelected(patch: Partial<NormalizedBox>) {
    if (!selected) return;
    onChange({
      ...labels,
      boxes: labels.boxes.map((box) =>
        box.id === selected.id ? { ...box, ...patch } : box,
      ),
    });
  }

  function updateGeometry(key: "cx" | "cy" | "w" | "h", value: number) {
    if (!selected || Number.isNaN(value)) return;
    const next = { ...selected, [key]: clamp(value, 0, 1) };
    const rect = boxToRect(next);
    const clamped = {
      x: clamp(rect.x, 0, 1 - Math.min(rect.w, 1)),
      y: clamp(rect.y, 0, 1 - Math.min(rect.h, 1)),
      w: Math.min(rect.w, 1),
      h: Math.min(rect.h, 1),
    };
    updateSelected({
      cx: clamped.x + clamped.w / 2,
      cy: clamped.y + clamped.h / 2,
      w: clamped.w,
      h: clamped.h,
    });
  }

  return (
    <section className="panel inspector">
      <div className="panel__header">
        <h2>Labels</h2>
        <span className={`pill${image.labels_edited_at ? " pill--edited" : ""}`}>
          {image.labels_edited_at ? "edited" : "imported"} · v{image.labels_version}
        </span>
      </div>

      <div className="inspector__section">
        <h3>Draw category</h3>
        <div className="category-list">
          {categories.length === 0 && <p className="muted">No categories configured.</p>}
          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              className={`category-chip${activeCategoryId === category.id ? " category-chip--active" : ""}`}
              onClick={() => onActiveCategory(category.id)}
              disabled={readOnly}
            >
              <span className="swatch" style={{ background: categoryColor(categories, category.id) }} />
              {category.name}
            </button>
          ))}
        </div>
      </div>

      <div className="inspector__section">
        <h3>Boxes ({labels.boxes.length})</h3>
        <ul className="box-list">
          {labels.boxes.map((box, index) => {
            const color = categoryColor(categories, box.category_id);
            return (
              <li key={box.id}>
                <button
                  type="button"
                  className={`box-list__item${box.id === selectedBoxId ? " box-list__item--active" : ""}`}
                  onClick={() => onSelectBox(box.id)}
                >
                  <span className="swatch" style={{ background: color }} />
                  <span className="box-list__name">
                    {box.category_name ?? `#${box.category_id}`} · {index + 1}
                  </span>
                  <span className="box-list__id">{box.id}</span>
                </button>
              </li>
            );
          })}
          {labels.boxes.length === 0 && <li className="muted">No boxes yet. Drag on the image to draw one.</li>}
        </ul>
      </div>

      {selected && (
        <div className="inspector__section">
          <h3>Selected box</h3>
          <label className="field">
            <span>Category</span>
            <select
              value={selected.category_id}
              disabled={readOnly}
              onChange={(event) => {
                const categoryId = Number(event.target.value);
                const category = categories.find((item) => item.id === categoryId);
                updateSelected({
                  category_id: categoryId,
                  category_name: category?.name,
                });
              }}
            >
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
          <div className="field-grid">
            {(["cx", "cy", "w", "h"] as const).map((key) => (
              <label className="field" key={key}>
                <span>{key.toUpperCase()}</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.001}
                  value={Number(selected[key].toFixed(4))}
                  disabled={readOnly}
                  onChange={(event) => updateGeometry(key, Number(event.target.value))}
                />
              </label>
            ))}
          </div>
          {selected.confidence !== undefined && (
            <p className="muted">Confidence: {selected.confidence.toFixed(3)}</p>
          )}
          <button
            type="button"
            className="button button--danger button--small"
            disabled={readOnly}
            onClick={() => {
              onChange({ ...labels, boxes: labels.boxes.filter((box) => box.id !== selected.id) });
              onSelectBox(null);
            }}
          >
            Delete box
          </button>
        </div>
      )}

      <div className="inspector__actions">
        <button
          type="button"
          className="button button--primary"
          onClick={onSave}
          disabled={readOnly || saving || !dirty}
        >
          {saving ? "Saving…" : "Save labels"}
        </button>
        <button
          type="button"
          className="button button--ghost"
          onClick={onReset}
          disabled={readOnly || saving}
        >
          Reset to imported
        </button>
      </div>
      {readOnly && <p className="notice">Read-only: you are not assigned to this image's portion.</p>}
    </section>
  );
}
