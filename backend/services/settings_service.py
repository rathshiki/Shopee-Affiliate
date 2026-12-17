from typing import Optional

from dotenv import dotenv_values
from sqlalchemy.orm import Session

from backend.config import ROOT_DIR, settings
from backend.database import SessionLocal
from backend.models import AppSetting

VALID_EXECUTION_MODES = ("auto_fallback", "prompt_only", "full_auto")


def _read_env_defaults() -> dict[str, str]:
    env_file = ROOT_DIR / ".env"
    vals: dict[str, str] = {}
    if env_file.exists():
        raw = dotenv_values(env_file)
        for k, v in raw.items():
            if v is not None:
                vals[k] = str(v).strip()
    return {
        "gemini_api_key": vals.get("GEMINI_API_KEY") or (settings.GEMINI_API_KEY or "").strip(),
        "gemini_text_model": vals.get("GEMINI_TEXT_MODEL") or settings.GEMINI_TEXT_MODEL,
        "gemini_image_model": vals.get("GEMINI_IMAGE_MODEL") or settings.GEMINI_IMAGE_MODEL,
        "gemini_video_model": vals.get("GEMINI_VIDEO_MODEL") or settings.GEMINI_VIDEO_MODEL,
        "fal_api_key": vals.get("FAL_API_KEY") or (settings.FAL_API_KEY or "").strip(),
        "comfyui_url": vals.get("COMFYUI_URL") or (settings.COMFYUI_URL or "http://127.0.0.1:8188").strip(),
        "comfyui_dir": vals.get("COMFYUI_DIR") or (settings.COMFYUI_DIR or "").strip(),
        "video_budget_tier": vals.get("VIDEO_BUDGET_TIER") or "veo_fast",
        "execution_mode": "auto_fallback",
    }


def _get_db_map(db: Session) -> dict[str, str]:
    rows = db.query(AppSetting).all()
    return {r.key: (r.value or "") for r in rows}


def get_effective_settings(db: Optional[Session] = None) -> dict[str, str]:
    defaults = _read_env_defaults()
    close_db = False
    if db is None:
        db = SessionLocal()
        close_db = True

    try:
        stored = _get_db_map(db)
        api_key = stored.get("gemini_api_key", "") or defaults["gemini_api_key"]
        if api_key == "your_gemini_api_key_here":
            api_key = ""
        fal_key = stored.get("fal_api_key", "") or defaults["fal_api_key"]
        if fal_key == "your_fal_api_key_here":
            fal_key = ""
        text_model = stored.get("gemini_text_model", "") or defaults["gemini_text_model"]
        image_model = stored.get("gemini_image_model", "") or defaults["gemini_image_model"]
        video_model = stored.get("gemini_video_model", "") or defaults["gemini_video_model"]
        comfyui_url = stored.get("comfyui_url", "") or defaults["comfyui_url"]
        comfyui_dir = stored.get("comfyui_dir", "") or defaults["comfyui_dir"]
        video_tier = stored.get("video_budget_tier", "") or defaults["video_budget_tier"]
        exec_mode = stored.get("execution_mode", "") or defaults["execution_mode"]
        if exec_mode not in VALID_EXECUTION_MODES:
            exec_mode = "auto_fallback"

        return {
            "gemini_api_key": api_key.strip(),
            "gemini_text_model": text_model.strip(),
            "gemini_image_model": image_model.strip(),
            "gemini_video_model": video_model.strip(),
            "fal_api_key": fal_key.strip(),
            "comfyui_url": comfyui_url.strip().rstrip("/"),
            "comfyui_dir": comfyui_dir.strip(),
            "video_budget_tier": video_tier.strip(),
            "execution_mode": exec_mode,
        }
    finally:
        if close_db:
            db.close()


def mask_api_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 8:
        return "*" * len(key)
    return f"{key[:4]}{'*' * (len(key) - 8)}{key[-4:]}"


def update_app_settings(
    db: Session,
    gemini_api_key: Optional[str] = None,
    gemini_text_model: Optional[str] = None,
    gemini_image_model: Optional[str] = None,
    gemini_video_model: Optional[str] = None,
    fal_api_key: Optional[str] = None,
    comfyui_url: Optional[str] = None,
    comfyui_dir: Optional[str] = None,
    video_budget_tier: Optional[str] = None,
    execution_mode: Optional[str] = None,
) -> dict[str, str]:
    updates: dict[str, str] = {}
    if gemini_api_key is not None:
        cleaned = gemini_api_key.strip()
        if cleaned:
            updates["gemini_api_key"] = cleaned
    if fal_api_key is not None:
        cleaned_fal = fal_api_key.strip()
        if cleaned_fal:
            updates["fal_api_key"] = cleaned_fal
    if gemini_text_model is not None and gemini_text_model.strip():
        updates["gemini_text_model"] = gemini_text_model.strip()
    if gemini_image_model is not None and gemini_image_model.strip():
        updates["gemini_image_model"] = gemini_image_model.strip()
    if gemini_video_model is not None and gemini_video_model.strip():
        updates["gemini_video_model"] = gemini_video_model.strip()
    if video_budget_tier is not None and video_budget_tier.strip():
        updates["video_budget_tier"] = video_budget_tier.strip()
    if comfyui_url is not None and comfyui_url.strip():
        updates["comfyui_url"] = comfyui_url.strip().rstrip("/")
    if comfyui_dir is not None:
        updates["comfyui_dir"] = comfyui_dir.strip()
    if execution_mode is not None:
        if execution_mode not in VALID_EXECUTION_MODES:
            raise ValueError(f"Invalid execution_mode: {execution_mode}")
        updates["execution_mode"] = execution_mode

    for k, v in updates.items():
        row = db.query(AppSetting).filter(AppSetting.key == k).first()
        if row:
            row.value = v
        else:
            db.add(AppSetting(key=k, value=v))
    db.commit()
    return get_effective_settings(db)
