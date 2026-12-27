import type {
  AppSettings,
  BgmItem,
  ExecutionMode,
  ExportPackResult,
  ExtensionJob,
  ExtensionStatus,
  FontItem,
  HeadlineSegment,
  OpenFolderResult,
  PrepareTTSScriptResult,
  Product,
  ProductAsset,
  Project,
  RenderVideoResult,
  SuggestSceneBackgroundResult,
  TTSSentenceItem,
  TTSVoiceItem,
  TextStyleConfig,
  VideoBudgetTier,
  ComfyUIStatus,
} from "./types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8000";

export class QuotaError extends Error {
  code: string;
  step: string;
  constructor(message: string, step = "gemini") {
    super(message);
    this.name = "QuotaError";
    this.code = "INSUFFICIENT_CREDITS_OR_QUOTA";
    this.step = step;
  }
}

export function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  if (url.startsWith("/")) return `${API_BASE}${url}`;
  return `${API_BASE}/${url}`;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers || {}),
      },
      cache: "no-store",
    });
  } catch (networkErr) {
    const msg = networkErr instanceof Error ? networkErr.message : String(networkErr);
    throw new Error(`ไม่สามารถเชื่อมต่อ Backend API (${API_BASE}) ได้: ${msg}`);
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status} (${res.statusText || "Error"})`;
    let errBody: Record<string, unknown> | null = null;
    try {
      const rawText = await res.text();
      if (rawText) {
        try {
          errBody = JSON.parse(rawText);
          if (typeof errBody?.detail === "string") {
            detail = errBody.detail;
          } else if (Array.isArray(errBody?.detail)) {
            detail = errBody.detail
              .map((item: Record<string, unknown>) => {
                const loc = Array.isArray(item?.loc) ? item.loc.join(".") : "field";
                return `${loc}: ${String(item?.msg || "invalid")}`;
              })
              .join(" | ");
          } else if (typeof errBody?.message === "string") {
            detail = errBody.message;
          }
        } catch {
          detail = `HTTP ${res.status}: ${rawText.slice(0, 300)}`;
        }
      }
    } catch {}
    if (errBody?.code === "INSUFFICIENT_CREDITS_OR_QUOTA") {
      throw new QuotaError(detail, String(errBody.step || "gemini"));
    }
    throw new Error(`[HTTP ${res.status}] ${detail}`);
  }
  return res.json();
}

export async function getExtensionStatus(): Promise<ExtensionStatus> {
  return apiFetch<ExtensionStatus>("/api/extension/status");
}

export async function resumeCaptchaJob(jobId: string): Promise<{ status: string; job: ExtensionJob }> {
  return apiFetch(`/api/extension/jobs/${jobId}/resume`, { method: "POST" });
}

export async function listProducts(params: {
  q?: string;
  sort_by?: string;
  sort_dir?: string;
  min_commission_rate?: string;
  hide_used?: boolean;
}): Promise<Product[]> {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.sort_by) sp.set("sort_by", params.sort_by);
  if (params.sort_dir) sp.set("sort_dir", params.sort_dir);
  if (params.min_commission_rate) sp.set("min_commission_rate", params.min_commission_rate);
  if (params.hide_used) sp.set("hide_used", "true");
  return apiFetch<Product[]>(`/api/products?${sp.toString()}`);
}

export async function fetchProductDetails(
  productId: number,
  body?: { sub_id_1?: string; links_only?: boolean }
): Promise<{ status: string; extension_connected: boolean; sub_id_1?: string; job: ExtensionJob }> {
  return apiFetch(`/api/products/${productId}/fetch-details`, {
    method: "POST",
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

export async function fetchProjectAffiliateLinks(
  projectId: number,
  body?: { sub_id_1?: string; links_only?: boolean }
): Promise<{ status: string; extension_connected: boolean; sub_id_1?: string; job: ExtensionJob }> {
  return apiFetch(`/api/projects/${projectId}/fetch-affiliate-links`, {
    method: "POST",
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

export async function listProjects(): Promise<Project[]> {
  return apiFetch<Project[]>("/api/projects");
}

export async function getProject(projectId: number): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}`);
}

export async function createManualLinkProject(body: {
  url: string;
  platform?: string;
  auto_pipeline_mode: "auto" | "manual_script";
}): Promise<{ project: Project; job: ExtensionJob; extension_connected: boolean }> {
  return apiFetch("/api/projects/manual-link", {
    method: "POST",
    body: JSON.stringify({
      url: body.url,
      platform: body.platform || "shopee",
      auto_pipeline_mode: body.auto_pipeline_mode,
    }),
  });
}

export async function createProjectFromProduct(body: {
  product_id: number;
  auto_pipeline_mode?: string;
  force_new?: boolean;
}): Promise<Project> {
  return apiFetch<Project>("/api/projects/from-product", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updateProject(
  projectId: number,
  body: Partial<
    Pick<
      Project,
      | "name"
      | "affiliate_link"
      | "affiliate_link_shopee"
      | "affiliate_link_fb"
      | "affiliate_sub_id_1"
      | "audio_mode"
      | "visual_preset"
      | "scene_background"
      | "headline_mode"
      | "independent_headlines"
      | "custom_script"
      | "storyboard_3shot"
      | "storyboard_multishot"
    >
  >
): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function submitManualFallback(
  projectId: number,
  body: {
    affiliate_link?: string;
    product_url?: string;
    title?: string;
    price?: number;
    description?: string;
    gallery_images: string[];
  }
): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}/manual-fallback`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// Settings & API Test
export async function getAppSettings(): Promise<AppSettings> {
  return apiFetch<AppSettings>("/api/settings");
}

export async function updateAppSettings(body: {
  gemini_api_key?: string;
  gemini_text_model?: string;
  gemini_image_model?: string;
  gemini_video_model?: string;
  fal_api_key?: string;
  comfyui_url?: string;
  comfyui_dir?: string;
  video_budget_tier?: string;
  execution_mode?: ExecutionMode;
}): Promise<AppSettings> {
  return apiFetch<AppSettings>("/api/settings", {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function testApiConnection(body: {
  gemini_api_key?: string;
  gemini_text_model?: string;
}): Promise<{ ok: boolean; model: string; reply: string }> {
  return apiFetch("/api/settings/test-api", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// Phase 2 APIs
export async function runProjectResearch(
  projectId: number,
  promptOnly = false
): Promise<Project> {
  return apiFetch<Project>(
    `/api/projects/${projectId}/run-research${promptOnly ? "?prompt_only=true" : ""}`,
    { method: "POST" }
  );
}

export async function runProjectDirector(projectId: number): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}/run-director`, { method: "POST" });
}

export async function runFullPhase2(
  projectId: number,
  promptOnly = false
): Promise<Project> {
  return apiFetch<Project>(
    `/api/projects/${projectId}/run-phase2${promptOnly ? "?prompt_only=true" : ""}`,
    { method: "POST" }
  );
}

export async function suggestSceneBackground(
  projectId: number,
  force = true
): Promise<SuggestSceneBackgroundResult> {
  return apiFetch<SuggestSceneBackgroundResult>(
    `/api/projects/${projectId}/suggest-scene-background`,
    {
      method: "POST",
      body: JSON.stringify({ force }),
    }
  );
}

export async function uploadShotKeyframe(
  projectId: number,
  shotMode: "3shot" | "multishot",
  shotNumber: number,
  file: File
): Promise<ProductAsset> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(
    `${API_BASE}/api/projects/${projectId}/shots/${shotMode}/${shotNumber}/upload-keyframe`,
    { method: "POST", body: form }
  );
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {}
    throw new Error(detail);
  }
  return res.json();
}

export async function draftCustomScript(
  projectId: number,
  body: {
    style: string;
    length_hint: string;
    notes?: string;
  }
): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}/draft-custom-script`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function generateFromCustomScript(
  projectId: number,
  customScript: string
): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}/generate-from-custom-script`, {
    method: "POST",
    body: JSON.stringify({ custom_script: customScript }),
  });
}

export async function toggleAssetPin(assetId: number, isPinned: boolean): Promise<ProductAsset> {
  return apiFetch<ProductAsset>(`/api/assets/${assetId}`, {
    method: "PATCH",
    body: JSON.stringify({ is_pinned: isPinned }),
  });
}

export async function setHeroAsset(assetId: number): Promise<ProductAsset> {
  return apiFetch<ProductAsset>(`/api/assets/${assetId}/set-hero`, {
    method: "POST",
  });
}

async function _postFormData<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {}
    throw new Error(detail);
  }
  return res.json();
}

export async function uploadReferenceAsset(
  projectId: number,
  file: File
): Promise<ProductAsset> {
  const form = new FormData();
  form.append("file", file);
  return _postFormData<ProductAsset>(`/api/projects/${projectId}/assets/upload`, form);
}

export async function uploadReferenceAssetsBatch(
  projectId: number,
  files: File[]
): Promise<ProductAsset[]> {
  const form = new FormData();
  for (const file of files) {
    form.append("files", file);
  }
  return _postFormData<ProductAsset[]>(
    `/api/projects/${projectId}/assets/upload-batch`,
    form
  );
}

// Phase 3 APIs
export async function generateKeyframes(
  projectId: number,
  shotMode: "3shot" | "multishot"
): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}/generate-keyframes`, {
    method: "POST",
    body: JSON.stringify({ shot_mode: shotMode }),
  });
}

export async function regenerateShot(
  projectId: number,
  shotMode: "3shot" | "multishot",
  shotNumber: number,
  qaFeedback?: string
): Promise<Project> {
  return apiFetch<Project>(
    `/api/projects/${projectId}/shots/${shotMode}/${shotNumber}/regenerate`,
    {
      method: "POST",
      body: JSON.stringify({ qa_feedback: qaFeedback || null }),
    }
  );
}

export async function deleteProjectShot(
  projectId: number,
  shotMode: "3shot" | "multishot",
  shotNumber: number,
  moveMode: "discard" | "move_next" | "move_prev" = "discard"
): Promise<Project> {
  return apiFetch<Project>(
    `/api/projects/${projectId}/shots/${shotMode}/${shotNumber}/delete`,
    {
      method: "POST",
      body: JSON.stringify({ move_mode: moveMode }),
    }
  );
}

export async function listVideoTiers(): Promise<VideoBudgetTier[]> {
  return apiFetch<VideoBudgetTier[]>("/api/projects/video-tiers");
}

export async function getComfyuiStatus(): Promise<ComfyUIStatus> {
  return apiFetch<ComfyUIStatus>("/api/projects/comfyui-status");
}

export async function generateShotVideos(
  projectId: number,
  body: {
    shot_mode: "3shot" | "multishot";
    budget_tier: string;
    scope: "hybrid_hook_demo" | "all_missing" | "all_force";
    video_model_override?: string;
  }
): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}/generate-videos`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function generateSingleShotVideo(
  projectId: number,
  shotMode: "3shot" | "multishot",
  shotNumber: number,
  body: {
    budget_tier: string;
    video_model_override?: string;
  }
): Promise<Project> {
  return apiFetch<Project>(
    `/api/projects/${projectId}/shots/${shotMode}/${shotNumber}/generate-video`,
    {
      method: "POST",
      body: JSON.stringify(body),
    }
  );
}

export async function listTtsVoices(): Promise<TTSVoiceItem[]> {
  return apiFetch<TTSVoiceItem[]>("/api/projects/tts-voices");
}

export async function prepareTtsScript(
  projectId: number,
  shotMode: "3shot" | "multishot" | "custom"
): Promise<PrepareTTSScriptResult> {
  return apiFetch<PrepareTTSScriptResult>(
    `/api/projects/${projectId}/prepare-tts-script`,
    {
      method: "POST",
      body: JSON.stringify({ shot_mode: shotMode }),
    }
  );
}

export async function generateTTS(
  projectId: number,
  body: {
    shot_mode: "3shot" | "multishot" | "custom";
    voice: string;
    rate: string;
    script_override?: string;
    sentences?: TTSSentenceItem[];
  }
): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}/generate-tts`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updateProjectSrt(
  projectId: number,
  srtContent: string
): Promise<Project> {
  return apiFetch<Project>(`/api/projects/${projectId}/srt`, {
    method: "PATCH",
    body: JSON.stringify({ srt_content: srtContent }),
  });
}

export async function exportProjectPack(projectId: number): Promise<ExportPackResult> {
  return apiFetch<ExportPackResult>(`/api/projects/${projectId}/export`, {
    method: "POST",
  });
}

// Phase 4 APIs
export async function uploadShotVideo(
  projectId: number,
  shotMode: "3shot" | "multishot",
  shotNumber: number,
  file: File
): Promise<ProductAsset> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(
    `${API_BASE}/api/projects/${projectId}/shots/${shotMode}/${shotNumber}/upload-video`,
    { method: "POST", body: form }
  );
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {}
    throw new Error(detail);
  }
  return res.json();
}

export async function listBgm(): Promise<BgmItem[]> {
  return apiFetch<BgmItem[]>("/api/bgm");
}

export async function uploadBgm(file: File): Promise<BgmItem> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${API_BASE}/api/bgm/upload`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {}
    throw new Error(detail);
  }
  return res.json();
}

export async function deleteBgm(filename: string): Promise<void> {
  await apiFetch(`/api/bgm/${encodeURIComponent(filename)}`, { method: "DELETE" });
}

export async function listFonts(): Promise<FontItem[]> {
  return apiFetch<FontItem[]>("/api/fonts");
}

export async function renderProjectVideo(
  projectId: number,
  body: {
    shot_mode: "3shot" | "multishot";
    bgm_filename?: string | null;
    bgm_volume: number;
    include_headline: boolean;
    headline_position: "top" | "bottom_mid";
    headline_mode?: "per_shot" | "independent";
    independent_headlines?: HeadlineSegment[];
    sync_duration_to_voiceover?: boolean;
    include_subtitles: boolean;
    include_voiceover: boolean;
    keep_original_audio: boolean;
    original_audio_volume?: number;
    headline_style?: TextStyleConfig;
    subtitle_style?: TextStyleConfig;
  }
): Promise<RenderVideoResult> {
  return apiFetch<RenderVideoResult>(`/api/projects/${projectId}/render-video`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function openProjectImagesFolder(projectId: number): Promise<OpenFolderResult> {
  return apiFetch<OpenFolderResult>(`/api/projects/${projectId}/open-images-folder`, {
    method: "POST",
  });
}
