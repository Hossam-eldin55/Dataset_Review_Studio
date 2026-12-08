import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Category, ImageDetail, NormalizedBox, NormalizedLabels } from "../api/types";
import {
  boxToRect,
  categoryColor,
  categoryName,
  clamp,
  moveRect,
  nextBoxId,
  normalizeRect,
  rectToBox,
  resizeRect,
  type NormalizedRect,
  type ResizeHandle,
} from "../lib/labels";

type DragState =
  | { mode: "draw"; start: { x: number; y: number }; current: { x: number; y: number } }
  | { mode: "move"; id: string; start: { x: number; y: number }; original: NormalizedRect }
  | {
      mode: "resize";
      id: string;
      handle: ResizeHandle;
      start: { x: number; y: number };
      original: NormalizedRect;
    };

const HANDLES: Array<{ key: ResizeHandle; fx: number; fy: number }> = [
  { key: "nw", fx: 0, fy: 0 },
  { key: "n", fx: 0.5, fy: 0 },
  { key: "ne", fx: 1, fy: 0 },
  { key: "e", fx: 1, fy: 0.5 },
  { key: "se", fx: 1, fy: 1 },
  { key: "s", fx: 0.5, fy: 1 },
  { key: "sw", fx: 0, fy: 1 },
  { key: "w", fx: 0, fy: 0.5 },
];

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

function applyRect(box: NormalizedBox, rect: NormalizedRect): NormalizedBox {
  return {
    ...box,
    cx: Math.round((rect.x + rect.w / 2) * 1e6) / 1e6,
    cy: Math.round((rect.y + rect.h / 2) * 1e6) / 1e6,
    w: Math.round(rect.w * 1e6) / 1e6,
    h: Math.round(rect.h * 1e6) / 1e6,
  };
}

export function LabelCanvasEditor({
  image,
  labels,
  selectedBoxId,
  onSelectBox,
  onChange,
  activeCategoryId,
  categories,
  readOnly,
  panMode,
}: {
  image: ImageDetail;
  labels: NormalizedLabels;
  selectedBoxId: string | null;
  onSelectBox: (id: string | null) => void;
  onChange: (labels: NormalizedLabels) => void;
  activeCategoryId: number;
  categories: Category[];
  readOnly: boolean;
  panMode: boolean;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [imageRect, setImageRect] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [tempRect, setTempRect] = useState<NormalizedRect | null>(null);
  const [imageState, setImageState] = useState<"loading" | "ready" | "error">("loading");
  const [naturalSize, setNaturalSize] = useState({
    w: image.width || 1000,
    h: image.height || 1000,
  });

  const naturalWidth = naturalSize.w;
  const naturalHeight = naturalSize.h;

  const measure = () => {
    const img = imageRef.current;
    if (!img) return;
    const boxW = img.offsetWidth;
    const boxH = img.offsetHeight;
    const naturalW = img.naturalWidth || image.width || 0;
    const naturalH = img.naturalHeight || image.height || 0;
    if (naturalW && naturalH) {
      setNaturalSize((prev) => (prev.w === naturalW && prev.h === naturalH ? prev : { w: naturalW, h: naturalH }));
    }
    if (!boxW || !boxH || !naturalW || !naturalH) {
      setImageRect({ left: img.offsetLeft, top: img.offsetTop, width: boxW, height: boxH });
      return;
    }
    // object-fit: contain letterboxes the image inside the element box.
    // Map the overlay to the actual rendered image content, not the element box.
    const scale = Math.min(boxW / naturalW, boxH / naturalH);
    const width = naturalW * scale;
    const height = naturalH * scale;
    setImageRect({
      left: img.offsetLeft + (boxW - width) / 2,
      top: img.offsetTop + (boxH - height) / 2,
      width,
      height,
    });
  };

  useLayoutEffect(() => {
    setImageState("loading");
    setTempRect(null);
    setNaturalSize({ w: image.width || 1000, h: image.height || 1000 });
    measure();
    const img = imageRef.current;
    if (!img) return;
    if (img.complete && img.naturalWidth > 0) {
      setImageState("ready");
      // Re-measure after layout settles for the new image.
      requestAnimationFrame(() => measure());
      requestAnimationFrame(() => requestAnimationFrame(() => measure()));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(img);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image.image_url]);

  useEffect(() => {
    if (readOnly) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (isTypingTarget(event.target) || !selectedBoxId) return;
      event.preventDefault();
      onChange({ ...labels, boxes: labels.boxes.filter((box) => box.id !== selectedBoxId) });
      onSelectBox(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [labels, onChange, onSelectBox, readOnly, selectedBoxId]);

  function toNormalized(event: React.PointerEvent): { x: number; y: number } {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const bounds = svg.getBoundingClientRect();
    return {
      x: clamp((event.clientX - bounds.left) / Math.max(1, bounds.width), 0, 1),
      y: clamp((event.clientY - bounds.top) / Math.max(1, bounds.height), 0, 1),
    };
  }

  function updateBoxRect(id: string, rect: NormalizedRect) {
    onChange({
      ...labels,
      boxes: labels.boxes.map((box) => (box.id === id ? applyRect(box, rect) : box)),
    });
  }

  function handlePointerDown(event: React.PointerEvent<SVGSVGElement>) {
    if (readOnly || panMode || event.button !== 0) return;
    const target = event.target as Element;
    const handle = target.closest<SVGElement>("[data-handle]")?.dataset.handle as
      | ResizeHandle
      | undefined;
    const boxId = target.closest<SVGElement>("[data-box-id]")?.dataset.boxId;
    const point = toNormalized(event);
    event.currentTarget.setPointerCapture(event.pointerId);

    if (boxId) {
      const box = labels.boxes.find((item) => item.id === boxId);
      if (!box) return;
      onSelectBox(boxId);
      const original = boxToRect(box);
      dragRef.current = handle
        ? { mode: "resize", id: boxId, handle, start: point, original }
        : { mode: "move", id: boxId, start: point, original };
      return;
    }

    onSelectBox(null);
    dragRef.current = { mode: "draw", start: point, current: point };
    setTempRect({ x: point.x, y: point.y, w: 0, h: 0 });
  }

  function handlePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const point = toNormalized(event);
    if (drag.mode === "draw") {
      drag.current = point;
      setTempRect(normalizeRect(drag.start.x, drag.start.y, point.x, point.y));
      return;
    }
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;
    const next =
      drag.mode === "move"
        ? moveRect(drag.original, dx, dy)
        : resizeRect(drag.original, drag.handle, dx, dy);
    updateBoxRect(drag.id, next);
  }

  function handlePointerUp(event: React.PointerEvent<SVGSVGElement>) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!drag || drag.mode !== "draw" || !tempRect) {
      setTempRect(null);
      return;
    }
    setTempRect(null);
    if (imageRect.width <= 0 || imageRect.height <= 0) return;
    if (tempRect.w * imageRect.width < 3 || tempRect.h * imageRect.height < 3) return;
    const id = nextBoxId(labels.boxes);
    const box = rectToBox(
      tempRect,
      id,
      activeCategoryId,
      categoryName(categories, activeCategoryId),
    );
    onChange({ ...labels, boxes: [...labels.boxes, box] });
    onSelectBox(id);
  }

  const handleRadius = Math.max(4, Math.min(naturalWidth, naturalHeight) * 0.009);

  return (
    <div ref={wrapperRef} className="canvas-editor">
      {imageState === "error" ? (
        <div className="canvas-editor__placeholder">
          <p>Image could not be loaded.</p>
          <code>{image.image_url}</code>
        </div>
      ) : (
        <>
          <img
            ref={imageRef}
            src={image.image_url}
            alt={image.filename}
            className="canvas-editor__image"
            draggable={false}
            onLoad={() => {
              setImageState("ready");
              measure();
              requestAnimationFrame(() => measure());
              requestAnimationFrame(() => requestAnimationFrame(() => measure()));
            }}
            onError={() => setImageState("error")}
          />
          {imageState === "loading" && (
            <div className="canvas-editor__loading">Loading image…</div>
          )}
          {imageState === "ready" && imageRect.width > 0 && imageRect.height > 0 && (
          <svg
            ref={svgRef}
            className={`canvas-editor__overlay${readOnly || panMode ? " canvas-editor__overlay--inert" : ""}`}
            viewBox={`0 0 ${naturalWidth} ${naturalHeight}`}
            preserveAspectRatio="none"
            style={{
              left: imageRect.left,
              top: imageRect.top,
              width: imageRect.width,
              height: imageRect.height,
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            {labels.boxes.map((box) => {
              const rect = boxToRect(box);
              const x = rect.x * naturalWidth;
              const y = rect.y * naturalHeight;
              const w = rect.w * naturalWidth;
              const h = rect.h * naturalHeight;
              const selected = box.id === selectedBoxId;
              const color = categoryColor(categories, box.category_id);
              return (
                <g key={box.id}>
                  <rect
                    data-box-id={box.id}
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    fill={color}
                    fillOpacity={selected ? 0.24 : 0.12}
                    stroke={color}
                    strokeWidth={selected ? 2.5 : 1.5}
                    vectorEffect="non-scaling-stroke"
                    className="canvas-editor__box"
                  />
                  <text
                    x={x + 4}
                    y={y + Math.max(10, naturalHeight * 0.02)}
                    fontSize={Math.max(10, naturalHeight * 0.018)}
                    fill={color}
                    className="canvas-editor__label"
                    pointerEvents="none"
                  >
                    {box.category_name ?? categoryName(categories, box.category_id) ?? box.category_id}
                  </text>
                  {selected &&
                    !readOnly &&
                    HANDLES.map((handle) => (
                      <circle
                        key={handle.key}
                        data-box-id={box.id}
                        data-handle={handle.key}
                        cx={x + w * handle.fx}
                        cy={y + h * handle.fy}
                        r={handleRadius}
                        fill="#ffffff"
                        stroke={color}
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                        className={`canvas-editor__handle canvas-editor__handle--${handle.key}`}
                      />
                    ))}
                </g>
              );
            })}
            {tempRect && (
              <rect
                x={tempRect.x * naturalWidth}
                y={tempRect.y * naturalHeight}
                width={tempRect.w * naturalWidth}
                height={tempRect.h * naturalHeight}
                fill="rgba(15,106,90,0.12)"
                stroke="var(--accent)"
                strokeWidth={2}
                strokeDasharray="6 4"
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            )}
          </svg>
          )}
        </>
      )}
    </div>
  );
}
