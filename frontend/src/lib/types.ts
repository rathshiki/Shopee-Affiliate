export interface ProductAsset {
  id: number;
  product_id: number | null;
  project_id: number | null;
  source_type: string;
  source_url: string | null;
  local_path: string | null;
  public_url: string | null;
  angle_type: string | null;
  clarity_score: number | null;
  is_hero: boolean;
  is_pinned: boolean;
  qa_status: string | null;
  qa_notes: string | null;
  shot_mode: string | null;
  shot_number: number | null;
  created_at: string;
}

export interface Product {
  id: number;
  platform: string;
  item_id: string;
  shop_id: string | null;
  title: string;
  price: number | null;
  price_text: string | null;
  commission_rate: number | null;
  estimated_commission: number | null;
  sales_count: number | null;
  sales_text: string | null;
  rating: number | null;
  cover_image_url: string | null;
  product_url: string | null;
  affiliate_link: string | null;
  affiliate_link_shopee: string | null;
  affiliate_link_fb: string | null;
  affiliate_sub_id_1: string | null;
  description: string | null;
  specs: Record<string, string>;
  gallery_images: string[];
  is_used_in_project: boolean;
  details_fetched: boolean;
  created_at: string;
  updated_at: string;
  assets: ProductAsset[];
}

export interface ResearchSource {
  title: string;
  url: string;
}

export interface ResearchSummary {
  product_category?: string;
  verified_specs?: string[];
  user_pain_points?: string[];
  key_selling_points?: string[];
  real_user_review_insights?: string[];
  target_audience?: string;
  usage_scenarios?: string[];
  suggested_hooks_th?: string[];
  caption_th?: string;
  hashtags?: string[];
  recommended_scene_background?: string;
  recommended_scene_background_reason?: string;
  sources?: ResearchSource[];
  raw_notes?: string;
}

export interface StoryboardShot {
  shot_number: number;
  shot_role: string;
  duration_sec: number;
  thai_script_line: string;
  on_screen_text_th: string;
  image_prompt_en: string;
  video_motion_prompt_en: string;
}

export interface HeadlineSegment {
  text: string;
  duration_sec?: number | null;
}

export interface Project {
  id: number;
  product_id: number | null;
  name: string;
  platform: string;
  entry_mode: string;
  auto_pipeline_mode: "auto" | "manual_script" | string;
  status: string;
  source_input_url: string | null;
  affiliate_link: string | null;
  affiliate_link_shopee: string | null;
  affiliate_link_fb: string | null;
  affiliate_sub_id_1: string | null;
  audio_mode: "auto" | "with_voiceover" | "no_voiceover" | string;
  visual_preset: string;
  scene_background: string | null;
  headline_mode?: "per_shot" | "independent" | string;
  independent_headlines?: HeadlineSegment[] | null;
  custom_script: string | null;
  voiceover_recommendation: "with_voiceover" | "no_voiceover" | string | null;
  voiceover_reason: string | null;
  research_summary: ResearchSummary | null;
  storyboard_3shot: StoryboardShot[] | null;
  storyboard_multishot: StoryboardShot[] | null;
  srt_content: string | null;
  audio_path: string | null;
  export_dir: string | null;
  error_message: string | null;
  tts_notice?: string | null;
  created_at: string;
  updated_at: string;
  product: Product | null;
  assets: ProductAsset[];
}

export interface ExtensionJob {
  id: number;
  job_id: string;
  job_type: string;
  status: string;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error_message: string | null;
  tab_id: number | null;
  captcha_url: string | null;
  project_id: number | null;
  product_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface ExtensionStatus {
  connected: boolean;
  active_connections: number;
  extension_version: string | null;
  last_seen_at: string | null;
  pending_jobs: number;
  captcha_blocked_jobs: ExtensionJob[];
}

export type ExecutionMode = "auto_fallback" | "prompt_only" | "full_auto";

export interface AppSettings {
  has_api_key: boolean;
  api_key_masked: string;
  has_fal_key?: boolean;
  fal_api_key_masked?: string;
  gemini_text_model: string;
  gemini_image_model: string;
  gemini_video_model?: string;
  comfyui_url?: string;
  comfyui_dir?: string;
  video_budget_tier?: string;
  execution_mode: ExecutionMode;
}

export interface ComfyUIStatus {
  installed: boolean;
  running: boolean;
  comfyui_url: string;
  comfyui_dir: string | null;
  model_ready: boolean;
  model_name: string | null;
  has_gguf_node: boolean;
  has_vhs_node: boolean;
  workflow_file: string;
  note: string;
}

export interface VideoBudgetTier {
  id: string;
  label: string;
  tier_group: "budget" | "balanced" | "premium" | string;
  provider: "google_genai" | "fal_ai" | string;
  model_id: string;
  requires_key_type: "gemini_api_key" | "fal_api_key" | string;
  est_usd_per_sec: number;
  est_thb_per_5s: number;
  description: string;
}

export interface ExportPackResult {
  pack_name: string;
  export_dir: string;
  zip_path: string;
  zip_download_url: string;
  files: string[];
}

export interface BgmItem {
  filename: string;
  size_bytes: number;
  public_url: string;
}

export interface RenderVideoResult {
  shot_mode: string;
  filename?: string | null;
  platform_tag?: string | null;
  local_path: string;
  public_url: string;
  download_url: string;
  duration_sec: number;
  file_size_bytes: number;
}

export interface FontItem {
  id: string;
  filename: string;
  font_family: string;
  label: string;
  description: string;
  featured?: boolean;
  url: string;
  size_bytes: number;
}

export interface TextStyleConfig {
  font_family: string;
  font_size: number;
  text_color: string;
  outline_color: string;
  bg_color: string;
  use_box: boolean;
  outline_width: number;
  shadow_depth: number;
  alignment: 8 | 2;
  margin_v: number;
  margin_l?: number;
  margin_r?: number;
}

export interface TTSSentenceItem {
  text: string;
  pause_sec: number;
  shot_number?: number | null;
}

export interface PrepareTTSScriptResult {
  shot_mode: string;
  sentences: TTSSentenceItem[];
  full_text: string;
}

export interface TTSVoiceItem {
  id: string;
  label: string;
  gender: "female" | "male" | string;
  provider: "google_free" | "edge_tts" | "gemini_tts" | string;
  requires_api_key: boolean;
  description: string;
}

export interface SuggestSceneBackgroundResult {
  scene_background: string;
  reason: string;
  source: "ai" | "research" | "fallback" | "existing" | string;
  presets: string[];
  project: Project | null;
}

export interface OpenFolderResult {
  ok: boolean;
  opened: boolean;
  folder_name: string;
  folder_path: string;
  is_google_drive: boolean;
  message: string;
}
