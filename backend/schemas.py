from datetime import datetime
from typing import Any, Optional
from pydantic import BaseModel, Field


class ProductIngestItem(BaseModel):
    platform: str = "shopee"
    item_id: str
    shop_id: Optional[str] = None
    title: str
    price: Optional[float] = None
    price_text: Optional[str] = None
    commission_rate: Optional[float] = None
    estimated_commission: Optional[float] = None
    sales_count: Optional[int] = None
    sales_text: Optional[str] = None
    rating: Optional[float] = None
    cover_image_url: Optional[str] = None
    product_url: Optional[str] = None
    affiliate_link: Optional[str] = None
    raw_payload: Optional[dict[str, Any]] = None


class ProductIngestRequest(BaseModel):
    platform: str = "shopee"
    source_url: Optional[str] = None
    items: list[dict[str, Any]]


class ProductAssetOut(BaseModel):
    id: int
    product_id: Optional[int] = None
    project_id: Optional[int] = None
    source_type: str
    source_url: Optional[str] = None
    local_path: Optional[str] = None
    public_url: Optional[str] = None
    angle_type: Optional[str] = None
    clarity_score: Optional[float] = None
    is_hero: bool
    is_pinned: bool
    qa_status: Optional[str] = None
    qa_notes: Optional[str] = None
    shot_mode: Optional[str] = None
    shot_number: Optional[int] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ProductOut(BaseModel):
    id: int
    platform: str
    item_id: str
    shop_id: Optional[str] = None
    title: str
    price: Optional[float] = None
    price_text: Optional[str] = None
    commission_rate: Optional[float] = None
    estimated_commission: Optional[float] = None
    sales_count: Optional[int] = None
    sales_text: Optional[str] = None
    rating: Optional[float] = None
    cover_image_url: Optional[str] = None
    product_url: Optional[str] = None
    affiliate_link: Optional[str] = None
    affiliate_link_shopee: Optional[str] = None
    affiliate_link_fb: Optional[str] = None
    affiliate_sub_id_1: Optional[str] = None
    description: Optional[str] = None
    specs: Optional[Any] = None
    gallery_images: list[str] = Field(default_factory=list)
    is_used_in_project: bool
    details_fetched: bool
    created_at: datetime
    updated_at: datetime
    assets: list[ProductAssetOut] = Field(default_factory=list)


class ManualLinkProjectCreate(BaseModel):
    url: str
    platform: str = "shopee"
    auto_pipeline_mode: str = "auto"  # "auto" | "manual_script"
    audio_mode: str = "auto"  # "auto" | "with_voiceover" | "no_voiceover"
    visual_preset: str = "Full Review Showcase"


class ProjectFromProductCreate(BaseModel):
    product_id: int
    auto_pipeline_mode: str = "auto"
    audio_mode: str = "auto"
    visual_preset: str = "Full Review Showcase"
    force_new: bool = False


class HeadlineSegment(BaseModel):
    text: str
    duration_sec: Optional[float] = None


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    affiliate_link: Optional[str] = None
    affiliate_link_shopee: Optional[str] = None
    affiliate_link_fb: Optional[str] = None
    affiliate_sub_id_1: Optional[str] = None
    audio_mode: Optional[str] = None
    visual_preset: Optional[str] = None
    scene_background: Optional[str] = None
    headline_mode: Optional[str] = None  # "per_shot" | "independent"
    independent_headlines: Optional[list[HeadlineSegment]] = None
    custom_script: Optional[str] = None
    storyboard_3shot: Optional[list[dict[str, Any]]] = None
    storyboard_multishot: Optional[list[dict[str, Any]]] = None


class CustomScriptGenerateRequest(BaseModel):
    custom_script: str


class DraftCustomScriptRequest(BaseModel):
    style: str = "รีวิวป้ายยาแบบเพื่อนเล่า (เป็นกันเอง)"
    length_hint: str = "short_15s"  # "short_15s" | "medium_25s" | "detailed_40s"
    notes: Optional[str] = None


class AssetPinUpdateRequest(BaseModel):
    is_pinned: bool


class FetchAffiliateLinksRequest(BaseModel):
    sub_id_1: Optional[str] = None
    links_only: Optional[bool] = None


class ManualFallbackScrapeInput(BaseModel):
    affiliate_link: Optional[str] = None
    product_url: Optional[str] = None
    title: Optional[str] = None
    price: Optional[float] = None
    description: Optional[str] = None
    gallery_images: list[str] = Field(default_factory=list)


class ProjectOut(BaseModel):
    id: int
    product_id: Optional[int] = None
    name: str
    platform: str
    entry_mode: str
    auto_pipeline_mode: str
    status: str
    source_input_url: Optional[str] = None
    affiliate_link: Optional[str] = None
    affiliate_link_shopee: Optional[str] = None
    affiliate_link_fb: Optional[str] = None
    affiliate_sub_id_1: Optional[str] = None
    audio_mode: str
    visual_preset: str
    scene_background: Optional[str] = None
    headline_mode: str = "per_shot"
    independent_headlines: Optional[list[dict[str, Any]]] = None
    custom_script: Optional[str] = None
    voiceover_recommendation: Optional[str] = None
    voiceover_reason: Optional[str] = None
    research_summary: Optional[Any] = None
    storyboard_3shot: Optional[Any] = None
    storyboard_multishot: Optional[Any] = None
    srt_content: Optional[str] = None
    audio_path: Optional[str] = None
    export_dir: Optional[str] = None
    error_message: Optional[str] = None
    tts_notice: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    product: Optional[ProductOut] = None
    assets: list[ProductAssetOut] = Field(default_factory=list)


class SuggestSceneBackgroundRequest(BaseModel):
    force: bool = True


class SuggestSceneBackgroundOut(BaseModel):
    scene_background: str
    reason: str = ""
    source: str = "ai"  # "ai" | "research" | "fallback"
    presets: list[str] = Field(default_factory=list)
    project: Optional[ProjectOut] = None


class ExtensionJobOut(BaseModel):
    id: int
    job_id: str
    job_type: str
    status: str
    payload: dict[str, Any] = Field(default_factory=dict)
    result: Optional[dict[str, Any]] = None
    error_message: Optional[str] = None
    tab_id: Optional[int] = None
    captcha_url: Optional[str] = None
    project_id: Optional[int] = None
    product_id: Optional[int] = None
    created_at: datetime
    updated_at: datetime


class ExtensionStatusOut(BaseModel):
    connected: bool
    active_connections: int
    extension_version: Optional[str] = None
    last_seen_at: Optional[datetime] = None
    pending_jobs: int = 0
    captcha_blocked_jobs: list[ExtensionJobOut] = Field(default_factory=list)


class JobResultCallback(BaseModel):
    success: bool = True
    data: Optional[dict[str, Any]] = None
    error_message: Optional[str] = None
    captcha_required: bool = False
    captcha_url: Optional[str] = None
    tab_id: Optional[int] = None


class AppSettingsOut(BaseModel):
    has_api_key: bool
    api_key_masked: str
    has_fal_key: bool = False
    fal_api_key_masked: str = ""
    gemini_text_model: str
    gemini_image_model: str
    gemini_video_model: str = "veo-3.1-fast-generate-preview"
    comfyui_url: str = "http://127.0.0.1:8188"
    comfyui_dir: str = ""
    video_budget_tier: str = "veo_fast"
    execution_mode: str


class AppSettingsUpdate(BaseModel):
    gemini_api_key: Optional[str] = None
    gemini_text_model: Optional[str] = None
    gemini_image_model: Optional[str] = None
    gemini_video_model: Optional[str] = None
    fal_api_key: Optional[str] = None
    comfyui_url: Optional[str] = None
    comfyui_dir: Optional[str] = None
    video_budget_tier: Optional[str] = None
    execution_mode: Optional[str] = None


class VideoBudgetTierOut(BaseModel):
    id: str
    label: str
    tier_group: str  # "budget" | "balanced" | "premium"
    provider: str  # "google_genai" | "fal_ai"
    model_id: str
    requires_key_type: str  # "gemini_api_key" | "fal_api_key"
    est_usd_per_sec: float
    est_thb_per_5s: float
    description: str


class ComfyUIStatusOut(BaseModel):
    installed: bool
    running: bool
    comfyui_url: str
    comfyui_dir: Optional[str] = None
    model_ready: bool = False
    model_name: Optional[str] = None
    has_gguf_node: bool = False
    has_vhs_node: bool = False
    workflow_file: str = "affiliate_wan21_i2v_9x16.json"
    note: str = ""


class GenerateShotVideosRequest(BaseModel):
    shot_mode: str = "3shot"  # "3shot" | "multishot"
    budget_tier: str = "veo_fast"
    scope: str = "all_missing"  # "hybrid_hook_demo" | "all_missing" | "all_force"
    video_model_override: Optional[str] = None


class GenerateSingleShotVideoRequest(BaseModel):
    budget_tier: str = "veo_fast"
    video_model_override: Optional[str] = None


class TestApiConnectionRequest(BaseModel):
    gemini_api_key: Optional[str] = None
    gemini_text_model: Optional[str] = None


class GenerateKeyframesRequest(BaseModel):
    shot_mode: str = "3shot"  # "3shot" | "multishot"


class RegenerateShotRequest(BaseModel):
    qa_feedback: Optional[str] = None


class DeleteShotRequest(BaseModel):
    move_mode: str = "discard"  # "discard" | "move_next" | "move_prev"


class TTSSentenceItem(BaseModel):
    text: str
    pause_sec: float = 0.3
    shot_number: Optional[int] = None


class PrepareTTSScriptRequest(BaseModel):
    shot_mode: str = "3shot"  # "3shot" | "multishot" | "custom"


class PrepareTTSScriptOut(BaseModel):
    shot_mode: str
    sentences: list[TTSSentenceItem] = Field(default_factory=list)
    full_text: str = ""


class TTSVoiceItem(BaseModel):
    id: str
    label: str
    gender: str
    provider: str
    requires_api_key: bool = False
    description: str = ""


class GenerateTTSRequest(BaseModel):
    shot_mode: str = "3shot"  # "3shot" | "multishot" | "custom"
    voice: str = "google-th-female"
    rate: str = "+10%"
    script_override: Optional[str] = None
    sentences: Optional[list[TTSSentenceItem]] = None


class UpdateSrtRequest(BaseModel):
    srt_content: str


class ExportPackOut(BaseModel):
    pack_name: str
    export_dir: str
    zip_path: str
    zip_download_url: str
    files: list[str] = Field(default_factory=list)


class TextStyleConfig(BaseModel):
    font_family: str = "Kanit"
    font_size: int = 66
    text_color: str = "#FACC15"
    outline_color: str = "#000000"
    bg_color: Optional[str] = "#000000"
    use_box: bool = False
    outline_width: float = 6.0
    shadow_depth: float = 3.0
    alignment: int = 8  # 8=top-center, 2=bottom-center, 5=middle-center
    margin_v: int = 310
    margin_l: Optional[int] = None
    margin_r: Optional[int] = None


class RenderVideoRequest(BaseModel):
    shot_mode: str = "3shot"  # "3shot" | "multishot"
    bgm_filename: Optional[str] = None
    bgm_volume: float = 0.18
    include_headline: bool = True
    headline_position: str = "top"  # "top" | "bottom_mid"
    headline_mode: str = "per_shot"  # "per_shot" | "independent"
    independent_headlines: Optional[list[HeadlineSegment]] = None
    sync_duration_to_voiceover: bool = True
    include_subtitles: bool = True
    include_voiceover: bool = True
    keep_original_audio: bool = False
    original_audio_volume: float = 0.25
    headline_style: Optional[TextStyleConfig] = None
    subtitle_style: Optional[TextStyleConfig] = None


class RenderVideoOut(BaseModel):
    shot_mode: str
    filename: Optional[str] = None
    platform_tag: Optional[str] = None
    local_path: str
    public_url: str
    download_url: str
    duration_sec: float
    file_size_bytes: int


class OpenFolderOut(BaseModel):
    ok: bool = True
    opened: bool = False
    folder_name: str
    folder_path: str
    is_google_drive: bool = False
    message: str = ""
