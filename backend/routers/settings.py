from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.schemas import AppSettingsOut, AppSettingsUpdate, TestApiConnectionRequest
from backend.services.gemini_client import InsufficientCreditsOrQuotaError, test_gemini_connection
from backend.services.settings_service import (
    get_effective_settings,
    mask_api_key,
    update_app_settings,
)

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _to_out(cfg: dict[str, str]) -> AppSettingsOut:
    key = cfg.get("gemini_api_key", "")
    fal_key = cfg.get("fal_api_key", "")
    return AppSettingsOut(
        has_api_key=bool(key),
        api_key_masked=mask_api_key(key),
        has_fal_key=bool(fal_key),
        fal_api_key_masked=mask_api_key(fal_key),
        gemini_text_model=cfg["gemini_text_model"],
        gemini_image_model=cfg["gemini_image_model"],
        gemini_video_model=cfg.get("gemini_video_model", "veo-3.1-fast-generate-preview"),
        comfyui_url=cfg.get("comfyui_url", "http://127.0.0.1:8188"),
        comfyui_dir=cfg.get("comfyui_dir", ""),
        video_budget_tier=cfg.get("video_budget_tier", "veo_fast"),
        execution_mode=cfg["execution_mode"],
    )


@router.get("", response_model=AppSettingsOut)
def get_settings(db: Session = Depends(get_db)):
    return _to_out(get_effective_settings(db))


@router.patch("", response_model=AppSettingsOut)
def patch_settings(req: AppSettingsUpdate, db: Session = Depends(get_db)):
    try:
        updated = update_app_settings(
            db,
            gemini_api_key=req.gemini_api_key,
            gemini_text_model=req.gemini_text_model,
            gemini_image_model=req.gemini_image_model,
            gemini_video_model=req.gemini_video_model,
            fal_api_key=req.fal_api_key,
            comfyui_url=req.comfyui_url,
            comfyui_dir=req.comfyui_dir,
            video_budget_tier=req.video_budget_tier,
            execution_mode=req.execution_mode,
        )
        return _to_out(updated)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/test-api")
def test_api_connection(req: TestApiConnectionRequest, db: Session = Depends(get_db)):
    try:
        result = test_gemini_connection(
            db,
            api_key_override=req.gemini_api_key,
            text_model_override=req.gemini_text_model,
        )
        return result
    except InsufficientCreditsOrQuotaError as exc:
        return JSONResponse(
            status_code=exc.http_status,
            content={
                "ok": False,
                "code": exc.code,
                "step": exc.step,
                "detail": exc.message,
                "can_fallback_prompt_only": True,
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))
