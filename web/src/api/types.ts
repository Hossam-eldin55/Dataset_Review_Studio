export type Role = "admin" | "reviewer";
export type Status = "pending" | "accepted" | "rejected" | "skipped";
export type Scope = "mine" | "all";

export interface Category {
  id: number;
  name: string;
  color: string;
}

export interface Dataset {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  categories_json?: string;
  default_portion_size?: number;
  created_at?: string;
  updated_at?: string;
}

export interface DatasetDetail {
  dataset: Dataset;
  categories: Category[];
}

export interface PortionMember {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface Portion {
  id: string;
  dataset_id: string;
  name: string;
  slug: string;
  ordinal: number;
  start_index: number;
  end_index: number;
  image_count: number;
  pending_count?: number;
  accepted_count?: number;
  rejected_count?: number;
  skipped_count?: number;
  is_active: number;
  is_assigned: boolean;
  members?: PortionMember[];
  created_at?: string;
  updated_at?: string;
}

export interface NormalizedBox {
  id: string;
  category_id: number;
  category_name?: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  confidence?: number;
}

export interface NormalizedLabels {
  format: "normalized_v1";
  image_width?: number;
  image_height?: number;
  boxes: NormalizedBox[];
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
  labels_json: NormalizedLabels;
  imported_labels_json: NormalizedLabels;
  labels_source: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  mime_type: string | null;
  categories: Category[];
}

export interface Stats {
  total: number;
  pending: number;
  accepted: number;
  rejected: number;
  skipped: number;
  reviewed: number;
  scope: Scope;
  portion_id: string | null;
  updated_from: string | null;
  updated_to: string | null;
}

export interface ImagesResponse {
  items: ImageListItem[];
  next_cursor: string | null;
  stats: Stats;
}

export interface ReviewEvent {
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

export interface LabelEvent {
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

export interface UserPublic {
  id: string;
  email: string;
  name: string;
  role: Role;
  is_disabled: boolean;
}

export interface MeResponse {
  user: UserPublic;
  permissions: { role: Role };
}

export interface SetupStatus {
  setup_required: boolean;
}

export interface LabelSaveResponse {
  image: ImageDetail;
  changed: boolean;
  label_event: LabelEvent | null;
  warnings?: string[];
}

export interface StatusResponse {
  image: ImageListItem;
  changed: boolean;
  event: ReviewEvent | null;
}

export interface AuditItem extends ReviewEvent {
  image_url: string;
  image_key: string;
  portion_name: string | null;
}

export interface AuditResponse {
  items: AuditItem[];
  next_cursor: string | null;
}
