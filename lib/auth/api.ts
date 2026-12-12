/**
 * API client for Notator backend
 *
 * Handles JWT token management and provides typed fetch wrappers.
 */

const API_BASE = (() => {
  if (typeof window === "undefined") return "/api";
  const { electronAPI } = window;
  return electronAPI?.isElectron ? "https://notator.online/api" : "/api";
})();
const TOKEN_KEY = "notator_token";

// ─── Token Management ───

export function getToken(): string | null {
  try {
    return typeof window !== "undefined"
      ? (window.localStorage?.getItem?.(TOKEN_KEY) ?? null)
      : null;
  } catch {
    return null;
  }
}

export function setToken(token: string) {
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    throw new Error("Allow site storage to stay signed in.");
  }
}

export function removeToken() {
  try {
    window.localStorage?.removeItem(TOKEN_KEY);
  } catch {
    /* Storage is disabled. */
  }
}

function expireSession(status: number, token: string | null) {
  if (status === 401 && token && token === getToken()) {
    removeToken();
    window.dispatchEvent(new Event("notator:session-expired"));
  }
}

export function siteLink(path: string) {
  return new URL(
    path,
    window.electronAPI?.isElectron
      ? "https://notator.online"
      : window.location.origin,
  ).href;
}

// ─── Fetch Wrapper ───

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };

  if (token && (!path.startsWith("/auth/") || path === "/auth/session")) {
    headers.Authorization = `Bearer ${token}`;
  }

  // Don't set Content-Type for FormData (browser sets it with boundary)
  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    if (headers.Authorization) expireSession(response.status, token);
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      (data as { error?: string }).error ||
        `Request failed: ${response.status}`,
      response.status,
      Number(response.headers.get("Retry-After")) || undefined,
    );
  }

  return response.json();
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// ─── Auth API ───

export async function requestOtp(email: string) {
  return apiFetch<{ success: boolean; message: string }>("/auth/request-otp", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function verifyOtp(email: string, code: string) {
  return apiFetch<{
    token: string;
    user: UserPublic;
  }>("/auth/verify-otp", {
    method: "POST",
    body: JSON.stringify({ email, code }),
  });
}

export async function getSession() {
  return apiFetch<{ user: UserPublic }>("/auth/session");
}

// ─── User API ───

export async function getUserProfile(userId: string) {
  return apiFetch<{
    user: UserPublic;
    songs: SongPublic[];
    stats: { songCount: number; totalPlays: number };
  }>(`/users/${userId}`);
}

export async function updateProfile(
  userId: string,
  data: { display_name?: string; bio?: string },
) {
  return apiFetch<{ user: UserPublic }>(`/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

// ─── Songs API ───

export async function listSongs(params?: {
  page?: number;
  limit?: number;
  sort?: string;
  tag?: string;
  q?: string;
  mine?: boolean;
}) {
  const searchParams = new URLSearchParams();
  if (params?.mine) searchParams.set("mine", "1");
  if (params?.page) searchParams.set("page", String(params.page));
  if (params?.limit) searchParams.set("limit", String(params.limit));
  if (params?.sort) searchParams.set("sort", params.sort);
  if (params?.tag) searchParams.set("tag", params.tag);
  if (params?.q) searchParams.set("q", params.q);

  return apiFetch<{
    songs: SongPublic[];
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }>(`/songs?${searchParams.toString()}`);
}

export async function getSong(songId: string) {
  return apiFetch<{
    song: SongPublic;
    userLiked: boolean;
    userRating: number;
  }>(`/songs/${songId}`);
}

export async function publishSong(
  file: File | string,
  metadata: {
    title: string;
    description?: string;
    year?: string;
    tags?: string[];
    hardware?: string[];
    isPublic?: boolean;
    parentSongId?: string;
  },
) {
  const formData = new FormData();
  if (typeof file === "string") formData.append("fileId", file);
  else formData.append("file", file);
  formData.append("metadata", JSON.stringify(metadata));

  return apiFetch<{ song: SongPublic }>("/songs", {
    method: "POST",
    body: formData,
  });
}

export async function updateSong(
  songId: string,
  data: Partial<{
    title: string;
    description: string;
    year: string;
    tags: string[];
    hardware: string[];
    isPublic: boolean;
  }>,
) {
  return apiFetch<{ song: SongPublic }>(`/songs/${songId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export async function deleteSong(songId: string) {
  return apiFetch<{ success: boolean }>(`/songs/${songId}`, {
    method: "DELETE",
  });
}

// ─── Comments API ───

export async function getComments(songId: string) {
  return apiFetch<{ comments: CommentPublic[] }>(`/songs/${songId}/comments`);
}

export async function addComment(songId: string, body: string) {
  return apiFetch<{ comment: CommentPublic }>(`/songs/${songId}/comments`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}

// ─── Likes API ───

export async function toggleLike(songId: string) {
  return apiFetch<{ liked: boolean; likeCount: number }>(
    `/songs/${songId}/like`,
    { method: "POST" },
  );
}

// ─── Ratings API ───

export async function rateSong(songId: string, score: number) {
  return apiFetch<{
    userRating: number;
    avgRating: number;
    ratingCount: number;
  }>(`/songs/${songId}/rate`, {
    method: "POST",
    body: JSON.stringify({ score }),
  });
}

// ─── Files API ───

/** Omit folder for the root, or pass null to search the entire selected drive. */
export async function listFiles(folder?: string | null, drive?: string) {
  const params = new URLSearchParams();
  if (folder === null) params.set("all", "1");
  else if (folder) params.set("folder", folder);
  if (drive) params.set("drive", drive);
  return apiFetch<{
    files: FileRecord[];
    folders: string[];
    storage?: { usedBytes: number; limitBytes: number };
    role: "owner" | "editor" | "viewer";
  }>(`/files?${params}`);
}

// Multipart encoding discards File.lastModified. Send it separately for
// filesystem uploads. Pass null for files generated by the editor.
function fileUploadForm(
  file: File,
  folder?: string,
  sourceModifiedAt: number | null = file.lastModified,
) {
  const formData = new FormData();
  formData.append("file", file);
  if (folder) formData.append("folder", folder);
  if (sourceModifiedAt != null) {
    const iso = new Date(sourceModifiedAt).toJSON();
    if (iso?.length === 24) formData.append("sourceModifiedAt", iso);
  }
  return formData;
}

export async function uploadFile(
  file: File,
  folder?: string,
  sourceModifiedAt?: number | null,
) {
  return apiFetch<{ file: FileRecord }>("/files", {
    method: "POST",
    body: fileUploadForm(file, folder, sourceModifiedAt),
  });
}

export async function deleteFile(fileId: string) {
  return apiFetch<{ success: boolean }>(`/files?id=${fileId}`, {
    method: "DELETE",
  });
}

export async function setFileSharing(fileId: string, shared: boolean) {
  return apiFetch<{
    shared: boolean;
    shareUrl?: string;
    token?: string;
  }>(`/files/${fileId}/share`, {
    method: "POST",
    body: JSON.stringify({ shared }),
  });
}

export function uploadFileWithProgress(
  file: File,
  folder: string | undefined,
  onProgress: (loaded: number, total: number) => void,
): Promise<{ file: FileRecord }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = fileUploadForm(file, folder);

    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) {
        onProgress(e.loaded, e.total);
      }
    });

    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error("Invalid response"));
        }
      } else {
        try {
          expireSession(xhr.status, token);
          const data = JSON.parse(xhr.responseText);
          reject(
            new ApiError(
              data.error || `Upload failed: ${xhr.status}`,
              xhr.status,
            ),
          );
        } catch {
          reject(new ApiError(`Upload failed: ${xhr.status}`, xhr.status));
        }
      }
    });

    xhr.addEventListener("error", () => {
      reject(new Error("Network error during upload"));
    });

    xhr.open("POST", `${API_BASE}/files`);
    const token = getToken();
    if (token) {
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    }
    xhr.send(formData);
  });
}

export function downloadUserFile(id: string) {
  return downloadFile("files", id);
}

export function downloadPublicSong(id: string) {
  return downloadFile("songs", id);
}

async function downloadFile(
  collection: "files" | "songs" | "shared",
  id: string,
): Promise<{
  buffer: ArrayBuffer;
  filename: string;
  revision?: number;
  role?: "owner" | "editor" | "viewer";
}> {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid song link");
  const token = collection === "shared" ? null : getToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const path =
    collection === "shared"
      ? `files/shared/${id}`
      : `${collection}/${id}/download`;
  const response = await fetch(`${API_BASE}/${path}`, {
    headers,
  });

  if (!response.ok) {
    if (headers.Authorization) expireSession(response.status, token);
    const data = await response.json().catch(() => ({}));
    throw new ApiError(
      (data as { error?: string }).error ||
        `Download failed: ${response.status}`,
      response.status,
      Number(response.headers.get("Retry-After")) || undefined,
    );
  }

  // Extract filename from Content-Disposition
  let filename = "file.son";
  const disposition = response.headers.get("Content-Disposition");
  if (disposition) {
    const match = disposition.match(/filename="?([^";\n]+)"?/);
    if (match) filename = match[1];
    const extended = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    if (extended) {
      try {
        filename = decodeURIComponent(extended[1]);
      } catch {
        /* Keep ASCII fallback. */
      }
    }
  }

  const buffer = await response.arrayBuffer();
  if (collection === "files") {
    const role = response.headers.get("X-Drive-Role");
    const revision = Number(response.headers.get("X-File-Revision"));
    if (
      (role === "owner" || role === "editor" || role === "viewer") &&
      Number.isSafeInteger(revision) &&
      revision > 0
    )
      return { buffer, filename, role, revision };
  }
  return { buffer, filename };
}

// ─── Stats API ───

export async function getCommunityStats() {
  return apiFetch<{
    users: number;
    songs: number;
    plays: number;
    comments: number;
  }>("/stats");
}

// ─── Public Types ───

export interface UserPublic {
  id: string;
  email?: string;
  display_name: string | null;
  bio: string | null;
  avatar_url: string | null;
  created_at: string;
}

export interface SongPublic {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  year: string | null;
  tags: string | null;
  hardware: string | null;
  file_size: number | null;
  is_public: number;
  version: number;
  parent_song_id: string | null;
  play_count: number;
  created_at: string;
  updated_at: string;
  // Joined fields
  author_name?: string;
  author_avatar?: string;
  avg_rating?: number;
  rating_count?: number;
  like_count?: number;
}

export interface CommentPublic {
  id: string;
  song_id: string;
  user_id: string;
  body: string;
  created_at: string;
  author_name?: string;
  author_avatar?: string;
}

export interface FileRecord {
  revision: number;
  source_modified_at?: string | null;
  catalog?: import("../archive/catalog").Catalog;
  id: string;
  user_id: string;
  filename: string;
  folder: string;
  file_size: number | null;
  is_shared?: number;
  share_token?: string | null;
  created_at: string;
}

export function downloadSharedFile(token: string) {
  return downloadFile("shared", token);
}

export function getBilling() {
  return apiFetch<{
    available: boolean;
    manage: boolean;
    upgraded: boolean;
    upgradedBytes: number;
  }>("/billing");
}

export function refreshBilling() {
  return apiFetch<{ success: boolean }>("/billing?refresh=1", {
    method: "POST",
  });
}

export function openBilling() {
  return apiFetch<{ url: string }>("/billing", { method: "POST" });
}

const localDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** D1 datetime('now') is UTC even though the value carries no zone. */
export function communityDate(value: string) {
  const utc = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)
    ? value.replace(" ", "T") + "Z"
    : value;
  const date = new Date(utc);
  return Number.isFinite(date.getTime()) ? localDate.format(date) : "";
}

export function labels(value: string | null | undefined): string[] {
  try {
    const list: unknown = JSON.parse(value || "[]");
    if (!Array.isArray(list)) return [];
    return [
      ...new Set(
        list
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.trim())
          .filter(Boolean),
      ),
    ];
  } catch {
    return [];
  }
}
