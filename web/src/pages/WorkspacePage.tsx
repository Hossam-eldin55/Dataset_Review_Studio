import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ApiError, errorMessage } from "../api/client";
import {
  qk,
  useDataset,
  useDatasets,
  useImages,
  useImage,
  usePortions,
  useResetLabels,
  useSaveLabels,
  useStatusMutation,
} from "../api/queries";
import type {
  ImageDetail,
  ImageListItem,
  NormalizedLabels,
  Status,
} from "../api/types";
import { useQueryClient } from "@tanstack/react-query";
import { AppShell } from "../components/AppShell";
import { FilterBar } from "../components/FilterBar";
import { HistoryPanel } from "../components/HistoryPanel";
import { ImageList } from "../components/ImageList";
import { ImageViewer } from "../components/ImageViewer";
import { LabelCanvasEditor } from "../components/LabelCanvasEditor";
import { LabelConflictDialog } from "../components/LabelConflictDialog";
import { LabelInspector } from "../components/LabelInspector";
import { ReviewActions } from "../components/ReviewActions";
import { StatsBar } from "../components/StatsBar";
import { useToast } from "../components/Toast";
import { useUnsavedGuard } from "../components/UnsavedGuard";
import { fromBoundary, toBoundary } from "../lib/dateRange";
import { emptyLabels, labelsEqual } from "../lib/labels";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

function cloneLabels(labels: NormalizedLabels): NormalizedLabels {
  return JSON.parse(JSON.stringify(labels)) as NormalizedLabels;
}

function latestFromConflict(error: ApiError): ImageDetail | null {
  const details = error.details as { image?: ImageDetail } | undefined;
  return details?.image ?? null;
}

export function WorkspacePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { setDirty } = useUnsavedGuard();

  const datasets = useDatasets();
  const datasetIdParam = searchParams.get("dataset_id");
  const datasetId = datasetIdParam ?? datasets.data?.items[0]?.id ?? null;
  const datasetDetail = useDataset(datasetId);

  const scope = searchParams.get("scope") ?? "mine";
  const status = searchParams.get("status") ?? "pending";
  const portionId = searchParams.get("portion_id") ?? "";
  const query = searchParams.get("q") ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const sort = searchParams.get("sort") ?? "path";
  const selectedParam = searchParams.get("image_id");

  const portions = usePortions(datasetId, scope);
  const imagesParams = useMemo(
    () => ({
      datasetId,
      scope,
      status,
      portionId,
      q: query,
      updatedFrom: fromBoundary(from || null),
      updatedTo: toBoundary(to || null),
      sort,
    }),
    [datasetId, scope, status, portionId, query, from, to, sort],
  );
  const images = useImages(imagesParams);
  const items = useMemo(
    () => images.data?.pages.flatMap((page) => page.items) ?? [],
    [images.data],
  );
  const stats = images.data?.pages[0]?.stats;

  const selectedId = selectedParam ?? items[0]?.id ?? null;
  const imageQuery = useImage(selectedId);
  const image = imageQuery.data?.image ?? null;

  const [draft, setDraft] = useState<NormalizedLabels | null>(null);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [activeCategoryId, setActiveCategoryId] = useState(0);
  const [conflict, setConflict] = useState<{ draft: unknown; latestVersion?: number } | null>(
    null,
  );
  const lastSelectionRef = useRef<string | null>(null);

  const saveLabels = useSaveLabels();
  const resetLabels = useResetLabels();
  const statusMutation = useStatusMutation();

  const versionKey = image ? `${image.id}:${image.version}` : null;

  useEffect(() => {
    if (!image) {
      setDraft(null);
      return;
    }
    setDraft(cloneLabels(image.labels_json));
    setSelectedBoxId(null);
    if (image.id !== lastSelectionRef.current) {
      setActiveCategoryId(image.categories[0]?.id ?? 0);
      lastSelectionRef.current = image.id;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionKey]);

  const draftLabels = draft ?? image?.labels_json ?? emptyLabels();
  const dirty = Boolean(image && draft && !labelsEqual(draft, image.labels_json));

  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty]);

  useEffect(() => {
    if (!dirty) return;
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  function confirmDiscard(): boolean {
    return !dirty || window.confirm("Discard unsaved label changes?");
  }

  function updateParams(
    patch: Record<string, string | null>,
    options: { resetImage?: boolean } = {},
  ) {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(patch)) {
          if (value === null || value === "") next.delete(key);
          else next.set(key, value);
        }
        if (options.resetImage !== false) next.delete("image_id");
        return next;
      },
      { replace: true },
    );
  }

  function withFilterGuard(apply: () => void) {
    if (!confirmDiscard()) return;
    apply();
  }

  function selectImageById(id: string | null) {
    updateParams({ image_id: id }, { resetImage: false });
  }

  function selectImage(item: ImageListItem) {
    if (item.id === selectedId) return;
    if (!confirmDiscard()) return;
    selectImageById(item.id);
  }

  function navigateRelative(delta: number) {
    const index = items.findIndex((item) => item.id === selectedId);
    if (index < 0) return;
    const target = items[index + delta];
    if (target) selectImage(target);
  }

  async function handleSave() {
    if (!image || !draft || !dirty) return;
    try {
      const result = await saveLabels.mutateAsync({
        imageId: image.id,
        imageUrl: image.image_url,
        expectedVersion: image.version,
        labels: draft,
      });
      if (result.changed) {
        pushToast(`Labels saved (version ${result.image.labels_version}).`, "success");
      } else {
        pushToast("Labels are unchanged.", "info");
      }
      if (result.warnings && result.warnings.length > 0) {
        pushToast(`${result.warnings.length} label warning(s): ${result.warnings[0]}`, "info");
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "LABEL_VERSION_CONFLICT") {
        const latest = latestFromConflict(caught);
        setConflict({ draft, latestVersion: latest?.version });
        queryClient.invalidateQueries({ queryKey: qk.image(image.id) });
      } else {
        pushToast(errorMessage(caught), "error");
      }
    }
  }

  async function handleReset() {
    if (!image) return;
    if (!window.confirm("Reset labels to the imported baseline? This discards human edits.")) {
      return;
    }
    try {
      const result = await resetLabels.mutateAsync({
        imageId: image.id,
        imageUrl: image.image_url,
        expectedVersion: image.version,
      });
      pushToast(
        result.changed ? "Labels reset to the imported baseline." : "Labels already match the import.",
        "success",
      );
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "LABEL_VERSION_CONFLICT") {
        const latest = latestFromConflict(caught);
        setConflict({ draft, latestVersion: latest?.version });
        queryClient.invalidateQueries({ queryKey: qk.image(image.id) });
      } else {
        pushToast(errorMessage(caught), "error");
      }
    }
  }

  function handleStatusError(caught: unknown) {
    if (!(caught instanceof ApiError)) {
      pushToast(errorMessage(caught), "error");
      return;
    }
    switch (caught.code) {
      case "STATUS_CONFLICT":
        pushToast("This image was updated by another user. Refreshing…", "error");
        queryClient.invalidateQueries({ queryKey: ["images"] });
        if (image) queryClient.invalidateQueries({ queryKey: qk.image(image.id) });
        break;
      case "STATUS_RESET_FORBIDDEN":
        pushToast(
          "Accepted/Rejected images cannot return to Pending. Change the decision or skip instead.",
          "error",
        );
        break;
      case "SKIPPED_TRANSITION_FORBIDDEN":
        pushToast("Return this image to Pending before accepting or rejecting it.", "error");
        if (image) queryClient.invalidateQueries({ queryKey: qk.image(image.id) });
        break;
      case "FORBIDDEN_EDIT":
        pushToast("Not assigned to this portion.", "error");
        break;
      case "TOO_MANY_ATTEMPTS":
        pushToast("Too many attempts. Please wait and try again.", "error");
        break;
      default:
        pushToast(caught.message, "error");
    }
  }

  async function applyStatus(next: Status) {
    if (!image || !image.can_edit) return;
    if (!confirmDiscard()) return;
    const index = items.findIndex((item) => item.id === image.id);
    const nextId = items[index + 1]?.id ?? items[index - 1]?.id ?? null;
    try {
      const result = await statusMutation.mutateAsync({
        imageId: image.id,
        imageUrl: image.image_url,
        status: next,
        fromStatus: image.status,
      });
      if (result.changed) pushToast(`Marked ${next}.`, "success");
      else pushToast("No change.", "info");
      selectImageById(nextId);
    } catch (caught) {
      handleStatusError(caught);
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isTypingTarget(event.target)) return;
      const meta = event.ctrlKey || event.metaKey;
      if (meta && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void handleSave();
        return;
      }
      if (meta || event.altKey) return;
      switch (event.key) {
        case "ArrowRight":
          event.preventDefault();
          void applyStatus("accepted");
          break;
        case "ArrowLeft":
          event.preventDefault();
          void applyStatus("rejected");
          break;
        case "s":
        case "S":
          event.preventDefault();
          void applyStatus("skipped");
          break;
        case "p":
        case "P":
          if (image?.status === "skipped") {
            event.preventDefault();
            void applyStatus("pending");
          }
          break;
        case "ArrowDown":
          event.preventDefault();
          navigateRelative(1);
          break;
        case "ArrowUp":
          event.preventDefault();
          navigateRelative(-1);
          break;
        case "f":
        case "F":
          event.preventDefault();
          window.dispatchEvent(new CustomEvent("drs:toggle-fullscreen"));
          break;
        case "Escape":
          setSelectedBoxId(null);
          break;
        default:
          break;
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, items, selectedId, dirty, draft]);

  const datasetName = datasetDetail.data?.dataset.name ?? "Dataset";
  const categories = image?.categories ?? datasetDetail.data?.categories ?? [];

  return (
    <AppShell>
      <div className="workspace">
        <div className="workspace__top">
          <FilterBar
            datasets={datasets.data?.items ?? []}
            datasetId={datasetId}
            onDataset={(id) =>
              withFilterGuard(() => updateParams({ dataset_id: id, portion_id: null }))
            }
            scope={scope}
            onScope={(value) =>
              withFilterGuard(() => updateParams({ scope: value, portion_id: null }))
            }
            portions={portions.data?.items ?? []}
            portionId={portionId}
            onPortion={(value) => withFilterGuard(() => updateParams({ portion_id: value || null }))}
            query={query}
            onQuery={(value) => withFilterGuard(() => updateParams({ q: value || null }))}
            from={from}
            to={to}
            onDates={(nextFrom, nextTo) =>
              withFilterGuard(() =>
                updateParams({ from: nextFrom || null, to: nextTo || null }),
              )
            }
            sort={sort}
            onSort={(value) => withFilterGuard(() => updateParams({ sort: value }))}
          />
          <StatsBar
            stats={stats}
            status={status}
            onStatus={(value) => withFilterGuard(() => updateParams({ status: value }))}
          />
        </div>

        <div className="workspace__body">
          <aside className="workspace__list panel">
            <div className="panel__header">
              <h2>{datasetName}</h2>
              <span className="muted">{items.length} shown</span>
            </div>
            <ImageList
              items={items}
              selectedId={selectedId}
              onSelect={selectImage}
              loading={images.isLoading}
              hasNextPage={Boolean(images.hasNextPage)}
              loadingMore={images.isFetchingNextPage}
              onLoadMore={() => void images.fetchNextPage()}
            />
          </aside>

          <section className="workspace__center">
            {image ? (
              <>
                <ImageViewer title={image.image_key}>
                  {({ panMode }) => (
                    <LabelCanvasEditor
                      image={image}
                      labels={draftLabels}
                      selectedBoxId={selectedBoxId}
                      onSelectBox={setSelectedBoxId}
                      onChange={setDraft}
                      activeCategoryId={activeCategoryId}
                      categories={categories}
                      readOnly={!image.can_edit}
                      panMode={panMode}
                    />
                  )}
                </ImageViewer>
                <ReviewActions
                  status={image.status}
                  canEdit={image.can_edit}
                  pending={statusMutation.isPending}
                  onAction={(next) => void applyStatus(next)}
                />
                <div className="image-meta">
                  <span>
                    <strong>{image.filename}</strong> · {image.portion_name ?? "No portion"}
                  </span>
                  <span>
                    {image.width && image.height ? `${image.width}×${image.height}` : "Size unknown"}
                    {image.bytes ? ` · ${Math.round(image.bytes / 1024)} KB` : ""}
                    {image.mime_type ? ` · ${image.mime_type}` : ""}
                  </span>
                  <span>
                    Image v{image.version} · Labels v{image.labels_version} ·{" "}
                    {image.labels_source}
                  </span>
                </div>
              </>
            ) : (
              <div className="workspace__empty panel">
                {images.isLoading || imageQuery.isLoading ? (
                  <p>Loading image…</p>
                ) : datasets.data?.items.length === 0 ? (
                  <>
                    <h2>No datasets yet</h2>
                    <p className="muted">
                      An admin can create one with the protected ingest endpoint, then images
                      appear here.
                    </p>
                  </>
                ) : (
                  <>
                    <h2>{stats && stats.pending === 0 ? "Nothing pending" : "No image selected"}</h2>
                    <p className="muted">
                      {stats && stats.skipped > 0
                        ? "All pending images are reviewed. Review skipped images to finish."
                        : "Adjust the filters or wait for new images to be imported."}
                    </p>
                    {stats && stats.skipped > 0 && (
                      <button
                        type="button"
                        className="button button--primary"
                        onClick={() => withFilterGuard(() => updateParams({ status: "skipped" }))}
                      >
                        Review skipped
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </section>

          <aside className="workspace__side">
            {image ? (
              <>
                <LabelInspector
                  image={image}
                  labels={draftLabels}
                  selectedBoxId={selectedBoxId}
                  onSelectBox={setSelectedBoxId}
                  onChange={setDraft}
                  activeCategoryId={activeCategoryId}
                  onActiveCategory={setActiveCategoryId}
                  dirty={dirty}
                  saving={saveLabels.isPending}
                  readOnly={!image.can_edit}
                  onSave={() => void handleSave()}
                  onReset={() => void handleReset()}
                />
                <HistoryPanel imageId={image.id} />
              </>
            ) : (
              <section className="panel">
                <h2>Editor</h2>
                <p className="muted">Select an image to review its labels.</p>
              </section>
            )}
          </aside>
        </div>
      </div>

      <LabelConflictDialog
        open={conflict !== null}
        draftJson={conflict?.draft}
        latestVersion={conflict?.latestVersion}
        onClose={() => setConflict(null)}
        onReload={() => {
          setConflict(null);
          if (image) {
            queryClient.invalidateQueries({ queryKey: qk.image(image.id) });
            queryClient.invalidateQueries({ queryKey: qk.labelEvents(image.id) });
          }
        }}
      />
    </AppShell>
  );
}
