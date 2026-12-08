import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { apiRequest, buildQuery } from "./client";
import type {
  AuditResponse,
  Dataset,
  DatasetDetail,
  ImageDetail,
  ImagesResponse,
  LabelEvent,
  LabelSaveResponse,
  MeResponse,
  Portion,
  ReviewEvent,
  Role,
  SetupStatus,
  Status,
  StatusResponse,
  UserPublic,
} from "./types";

export const qk = {
  me: ["me"] as const,
  setup: ["setup-status"] as const,
  datasets: ["datasets"] as const,
  dataset: (id: string | null) => ["dataset", id] as const,
  portions: (datasetId: string | null, scope: string) => ["portions", datasetId, scope] as const,
  images: (params: ImagesParams) => ["images", params] as const,
  image: (id: string | null) => ["image", id] as const,
  events: (id: string | null) => ["events", id] as const,
  labelEvents: (id: string | null) => ["label-events", id] as const,
  adminUsers: (q: string) => ["admin-users", q] as const,
  adminPortions: (datasetId: string | null) => ["admin-portions", datasetId] as const,
  adminAudit: (params: AuditParams) => ["admin-audit", params] as const,
};

export interface ImagesParams {
  datasetId: string | null;
  scope: string;
  status: string;
  portionId: string;
  q: string;
  updatedFrom: string | null;
  updatedTo: string | null;
  sort: string;
}

export interface AuditParams {
  datasetId: string | null;
  status: string;
  userId: string;
  from: string | null;
  to: string | null;
}

export function useMe() {
  return useQuery({
    queryKey: qk.me,
    queryFn: () => apiRequest<MeResponse>("/api/me"),
    retry: false,
    staleTime: 30_000,
  });
}

export function useSetupStatus() {
  return useQuery({
    queryKey: qk.setup,
    queryFn: () => apiRequest<SetupStatus>("/api/setup/status"),
    retry: false,
    staleTime: 10_000,
  });
}

export function useDatasets() {
  return useQuery({
    queryKey: qk.datasets,
    queryFn: () => apiRequest<{ items: Dataset[] }>("/api/datasets"),
  });
}

export function useDataset(datasetId: string | null) {
  return useQuery({
    queryKey: qk.dataset(datasetId),
    queryFn: () => apiRequest<DatasetDetail>(`/api/datasets/${datasetId}`),
    enabled: Boolean(datasetId),
  });
}

export function usePortions(datasetId: string | null, scope: string) {
  return useQuery({
    queryKey: qk.portions(datasetId, scope),
    queryFn: () =>
      apiRequest<{ items: Portion[] }>(`/api/portions?${buildQuery({ dataset_id: datasetId, scope, limit: 500 })}`),
    enabled: Boolean(datasetId),
  });
}

export function useImages(params: ImagesParams) {
  return useInfiniteQuery({
    queryKey: qk.images(params),
    queryFn: ({ pageParam }) =>
      apiRequest<ImagesResponse>(
        `/api/images?${buildQuery({
          dataset_id: params.datasetId,
          scope: params.scope,
          status: params.status,
          portion_id: params.portionId || null,
          q: params.q || null,
          updated_from: params.updatedFrom,
          updated_to: params.updatedTo,
          sort: params.sort,
          limit: 100,
          cursor: pageParam,
        })}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor,
    enabled: Boolean(params.datasetId),
  });
}

export function useImage(imageId: string | null) {
  return useQuery({
    queryKey: qk.image(imageId),
    queryFn: () => apiRequest<{ image: ImageDetail }>(`/api/images/${imageId}`),
    enabled: Boolean(imageId),
  });
}

export function useReviewEvents(imageId: string | null) {
  return useQuery({
    queryKey: qk.events(imageId),
    queryFn: () =>
      apiRequest<{ items: ReviewEvent[]; next_cursor: string | null }>(
        `/api/images/${imageId}/events?limit=50`,
      ),
    enabled: Boolean(imageId),
  });
}

export function useLabelEvents(imageId: string | null) {
  return useQuery({
    queryKey: qk.labelEvents(imageId),
    queryFn: () =>
      apiRequest<{ items: LabelEvent[]; next_cursor: string | null }>(
        `/api/images/${imageId}/label-events?limit=50`,
      ),
    enabled: Boolean(imageId),
  });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; password: string }) =>
      apiRequest<MeResponse>("/api/auth/login", { method: "POST", body: input }),
    onSuccess: (data) => {
      queryClient.setQueryData(qk.me, data);
      queryClient.invalidateQueries({ queryKey: qk.setup });
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<null>("/api/auth/logout", { method: "POST" }),
    onSuccess: () => queryClient.clear(),
  });
}

export function useBootstrap() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      setup_token: string;
      email: string;
      name: string;
      password: string;
    }) => apiRequest<MeResponse>("/api/setup/bootstrap", { method: "POST", body: input }),
    onSuccess: (data) => {
      queryClient.setQueryData(qk.me, data);
      queryClient.setQueryData(qk.setup, { setup_required: false });
    },
  });
}

function invalidateImage(queryClient: QueryClient, imageId: string | null) {
  queryClient.invalidateQueries({ queryKey: ["images"] });
  if (imageId) {
    queryClient.invalidateQueries({ queryKey: qk.image(imageId) });
    queryClient.invalidateQueries({ queryKey: qk.events(imageId) });
    queryClient.invalidateQueries({ queryKey: qk.labelEvents(imageId) });
  }
}

export function useStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      imageId: string;
      imageUrl: string;
      status: Status;
      fromStatus?: Status;
    }) =>
      apiRequest<StatusResponse>("/api/images/status", {
        method: "PATCH",
        body: {
          image_url: input.imageUrl,
          status: input.status,
          ...(input.fromStatus ? { from_status: input.fromStatus } : {}),
        },
      }),
    onSuccess: (_data, input) => invalidateImage(queryClient, input.imageId),
  });
}

export function useSaveLabels() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      imageId: string;
      imageUrl: string;
      expectedVersion: number;
      labels: unknown;
    }) =>
      apiRequest<LabelSaveResponse>("/api/images/labels", {
        method: "PUT",
        body: {
          image_url: input.imageUrl,
          expected_version: input.expectedVersion,
          labels_json: input.labels,
        },
      }),
    onSuccess: (data, input) => {
      queryClient.setQueryData(qk.image(input.imageId), { image: data.image });
      invalidateImage(queryClient, input.imageId);
    },
  });
}

export function useResetLabels() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { imageId: string; imageUrl: string; expectedVersion: number }) =>
      apiRequest<LabelSaveResponse>("/api/images/labels/reset", {
        method: "POST",
        body: { image_url: input.imageUrl, expected_version: input.expectedVersion },
      }),
    onSuccess: (data, input) => {
      queryClient.setQueryData(qk.image(input.imageId), { image: data.image });
      invalidateImage(queryClient, input.imageId);
    },
  });
}

export function useAdminUsers(query: string) {
  return useQuery({
    queryKey: qk.adminUsers(query),
    queryFn: () =>
      apiRequest<{ items: UserPublic[]; next_cursor: string | null }>(
        `/api/admin/users?${buildQuery({ q: query, limit: 200 })}`,
      ),
  });
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; name: string; password: string; role: Role }) =>
      apiRequest<{ user: UserPublic }>("/api/admin/users", { method: "POST", body: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-users"] }),
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      id: string;
      name?: string;
      role?: Role;
      is_disabled?: boolean;
    }) =>
      apiRequest<{ user: UserPublic }>(`/api/admin/users/${input.id}`, {
        method: "PATCH",
        body: { name: input.name, role: input.role, is_disabled: input.is_disabled },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-users"] }),
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (input: { id: string; password: string }) =>
      apiRequest<{ ok: true }>(`/api/admin/users/${input.id}/reset-password`, {
        method: "POST",
        body: { password: input.password },
      }),
  });
}

export function useAdminPortions(datasetId: string | null) {
  return useQuery({
    queryKey: qk.adminPortions(datasetId),
    queryFn: () =>
      apiRequest<{ items: Portion[] }>(
        `/api/admin/portions?${buildQuery({ dataset_id: datasetId, limit: 500 })}`,
      ),
    enabled: Boolean(datasetId),
  });
}

export function useRenamePortion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; name: string }) =>
      apiRequest<{ portion: Portion }>(`/api/admin/portions/${input.id}`, {
        method: "PATCH",
        body: { name: input.name },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-portions"] }),
  });
}

export function useSetPortionMembers() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; userIds: string[] }) =>
      apiRequest<{ portion_id: string; user_ids: string[] }>(
        `/api/admin/portions/${input.id}/members`,
        { method: "PUT", body: { user_ids: input.userIds } },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin-portions"] }),
  });
}

export function useAdminAudit(params: AuditParams) {
  return useInfiniteQuery({
    queryKey: qk.adminAudit(params),
    queryFn: ({ pageParam }) =>
      apiRequest<AuditResponse>(
        `/api/admin/audit?${buildQuery({
          dataset_id: params.datasetId,
          status: params.status,
          user_id: params.userId || null,
          from: params.from,
          to: params.to,
          limit: 100,
          cursor: pageParam,
        })}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor,
    enabled: Boolean(params.datasetId),
  });
}
