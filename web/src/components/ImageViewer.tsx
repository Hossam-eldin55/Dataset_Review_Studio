import { useEffect, useRef, useState, type ReactNode } from "react";

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

export function ImageViewer({
  children,
  title,
}: {
  children: (options: { panMode: boolean }) => ReactNode;
  title?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panMode, setPanMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const panDrag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    function onFullscreenChange() {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    }
    function onToggleRequest() {
      void toggleFullscreen();
    }
    document.addEventListener("fullscreenchange", onFullscreenChange);
    window.addEventListener("drs:toggle-fullscreen", onToggleRequest);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      window.removeEventListener("drs:toggle-fullscreen", onToggleRequest);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    function onWheel(event: WheelEvent) {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
      setZoom((current) => clampZoom(current * factor));
    }

    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, []);

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  function actualSize() {
    const image = containerRef.current?.querySelector("img");
    if (!image || !image.clientWidth) return;
    setZoom(clampZoom(image.naturalWidth / image.clientWidth));
    setPan({ x: 0, y: 0 });
  }

  async function toggleFullscreen() {
    const container = containerRef.current;
    if (!container) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await container.requestFullscreen();
    } catch {
      // Fullscreen may be blocked by the browser; ignore.
    }
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!panMode || event.button !== 0) return;
    panDrag.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = panDrag.current;
    if (!drag) return;
    setPan({
      x: drag.panX + (event.clientX - drag.x),
      y: drag.panY + (event.clientY - drag.y),
    });
  }

  function endPan(event: React.PointerEvent<HTMLDivElement>) {
    if (panDrag.current) {
      panDrag.current = null;
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
  }

  return (
    <div
      ref={containerRef}
      className={`viewer${panMode ? " viewer--pan" : ""}${isFullscreen ? " viewer--fullscreen" : ""}`}
    >
      <div
        className="viewer__stage"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        {children({ panMode })}
      </div>
      <div className="viewer__controls" onPointerDown={(event) => event.stopPropagation()}>
        {title && <span className="viewer__title" title={title}>{title}</span>}
        <button type="button" className="icon-button" onClick={() => setZoom((z) => clampZoom(z / 1.25))} aria-label="Zoom out">
          −
        </button>
        <span className="viewer__zoom">{Math.round(zoom * 100)}%</span>
        <button type="button" className="icon-button" onClick={() => setZoom((z) => clampZoom(z * 1.25))} aria-label="Zoom in">
          +
        </button>
        <button type="button" className="icon-button" onClick={resetView} title="Fit to view">
          Fit
        </button>
        <button type="button" className="icon-button" onClick={actualSize} title="Actual size">
          100%
        </button>
        <button
          type="button"
          className={`icon-button${panMode ? " icon-button--active" : ""}`}
          onClick={() => setPanMode((value) => !value)}
          title="Pan mode"
          aria-pressed={panMode}
        >
          ✋
        </button>
        <button type="button" className="icon-button" onClick={toggleFullscreen} title="Fullscreen (F)">
          {isFullscreen ? "⤢" : "⛶"}
        </button>
      </div>
    </div>
  );
}
