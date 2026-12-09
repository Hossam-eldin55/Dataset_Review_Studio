export type Role = "admin" | "reviewer";
export type Status = "pending" | "accepted" | "rejected" | "skipped";

export interface UserRow {
  id: string;
  email: string;
  email_normalized: string;
  name: string;
  role: Role;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
  password_alg: string;
  is_disabled: number;
  portion_id: string | null;
  portion_assigned_by: string | null;
  portion_assigned_at: string | null;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface UserPublic {
  id: string;
  email: string;
  name: string;
  role: Role;
  is_disabled: boolean;
}

export type SessionUser = UserPublic;

export interface DatasetRow {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  categories_json: string;
  default_portion_size: number;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: number;
  name: string;
  color: string;
}

export interface PortionRow {
  id: string;
  dataset_id: string;
  name: string;
  slug: string;
  ordinal: number;
  start_index: number;
  end_index: number;
  image_count: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ImageRow {
  id: string;
  dataset_id: string;
  portion_id: string | null;
  image_key: string;
  image_url: string;
  thumb_url: string | null;
  r2_original_key: string;
  r2_thumb_key: string | null;
  r2_label_key: string | null;
  source_relative_path: string;
  filename: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  mime_type: string | null;
  status: Status;
  labels_json: string;
  imported_labels_json: string;
  labels_version: number;
  labels_source: string;
  labels_edited_at: string | null;
  labels_edited_by: string | null;
  version: number;
  last_reviewed_at: string | null;
  last_reviewed_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ImageListRow extends ImageRow {
  portion_name: string | null;
}

export interface ImageListItem {
  id: string;
  dataset_id: string;
  portion_id: string | null;
  portion_name: string | null;
  image_key: string;
  image_url: string;
  thumb_url: string | null;
  filename: string;
  status: Status;
  version: number;
  labels_version: number;
  labels_edited_at: string | null;
  updated_at: string;
  last_reviewed_at: string | null;
  can_edit: boolean;
}

export interface ImageDetail extends ImageListItem {
  labels_json: unknown;
  imported_labels_json: unknown;
  labels_source: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  mime_type: string | null;
  categories: Category[];
}

export interface ReviewEventRow {
  id: string;
  dataset_id: string;
  image_id: string;
  user_id: string;
  from_status: Status;
  to_status: Status;
  created_at: string;
  note: string | null;
  user_name?: string;
  user_email?: string;
}

export interface AuditEventRow extends ReviewEventRow {
  image_url: string;
  image_key: string;
  portion_name: string | null;
}

export interface LabelEventRow {
  id: string;
  dataset_id: string;
  image_id: string;
  user_id: string;
  action: "save" | "reset" | "import";
  from_labels_version: number;
  to_labels_version: number;
  box_count_before: number;
  box_count_after: number;
  created_at: string;
  summary_json: string;
  user_name?: string;
  user_email?: string;
}

export interface Stats {
  total: number;
  pending: number;
  accepted: number;
  rejected: number;
  skipped: number;
  reviewed: number;
  scope: "mine" | "all";
  portion_id: string | null;
  updated_from: string | null;
  updated_to: string | null;
}

export interface CursorPayload {
  sort: "path" | "updated";
  key: string;
  id: string;
}
