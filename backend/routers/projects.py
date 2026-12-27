import json
import traceback
import uuid
from pathlib import Path
from typing import Awaitable, Callable, Optional
from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import desc
from sqlalchemy.orm import Session

from backend.config import resolve_asset_path, settings
from backend.database import get_db
from backend.models import ExtensionJob, Product, ProductAsset, Project
from backend.platforms.registry import get_adapter
from backend.schemas import (
    ComfyUIStatusOut,
    CustomScriptGenerateRequest,
    DeleteShotRequest,
    DraftCustomScriptRequest,
    ExportPackOut,
    FetchAffiliateLinksRequest,
    GenerateKeyframesRequest,
    GenerateShotVideosRequest,
    GenerateSingleShotVideoRequest,
    GenerateTTSRequest,
    ManualFallbackScrapeInput,
    ManualLinkProjectCreate,
    OpenFolderOut,
    PrepareTTSScriptOut,
    PrepareTTSScriptRequest,
    ProductAssetOut,
    ProjectFromProductCreate,
    ProjectOut,
    ProjectUpdate,
    RegenerateShotRequest,
    RenderVideoOut,
    RenderVideoRequest,
    SuggestSceneBackgroundOut,
    SuggestSceneBackgroundRequest,
    TTSSentenceItem,
    TTSVoiceItem,
    UpdateSrtRequest,
    VideoBudgetTierOut,
)
from backend.services.affiliate_subid import generate_product_sub_id_1, sanitize_sub_id
from backend.services.comfyui_service import get_comfyui_status
from backend.services.exporter import export_project_pack
from backend.services.gemini_client import InsufficientCreditsOrQuotaError, get_execution_mode
from backend.services.gemini_director import (
    draft_custom_script_with_gemini,
    generate_storyboards_from_custom_script,
    run_director_engine,
)
from backend.services.gemini_keyframes import (
    generate_keyframes_for_mode,
    generate_single_shot_keyframe,
)
from backend.services.gemini_research import run_visual_audit, run_web_research
from backend.services.image_downloader import download_gallery_images
from backend.services.scene_recommender import suggest_scene_background
from backend.services.serializers import asset_to_out, job_to_out, project_to_out
from backend.services.storage_paths import (
    get_product_folder_info,
    get_project_folder_info,
    open_folder_in_os,
)
from backend.services.tts_service import (
    generate_project_tts_and_srt,
    list_thai_voices,
    prepare_tts_sentences,
    save_srt_utf8_bom,
)
from backend.services.video_assembler import render_project_video
from backend.services.video_generator import (
    generate_single_shot_video,
    generate_videos_for_mode,
    list_video_budget_tiers,
)
from backend.ws_manager import ws_hub

router = APIRouter(prefix="/api/projects", tags=["projects"])


@router.post("/manual-link")
async def create_project_from_manual_link(
    req: ManualLinkProjectCreate,
    db: Session = Depends(get_db),
):
    url = req.url.strip()
    if not url:
        raise HTTPException(status_code=400, detail="URL is required")

    adapter = get_adapter(req.platform)
    if not adapter.is_supported_url(url):
        raise HTTPException(
            status_code=400,
            detail="กรุณาวางลิงก์ Shopee ที่ถูกต้อง (เช่น https://s.shopee.co.th/... หรือ https://shopee.co.th/...)",
        )

    shop_id, item_id = adapter.parse_ids_from_url(url)

    project = Project(
        name=f"Shopee Link ({item_id})" if item_id else "Shopee Affiliate Link Project",
        platform=req.platform,
        entry_mode="manual_link",
        auto_pipeline_mode=req.auto_pipeline_mode if req.auto_pipeline_mode in ("auto", "manual_script") else "auto",
        status="scraping",
        source_input_url=url,
        affiliate_link=url,
        audio_mode=req.audio_mode,
        visual_preset=req.visual_preset,
    )
    db.add(project)
    db.commit()
    db.refresh(project)

    job_id = f"job_{uuid.uuid4().hex[:12]}"
    job_payload = {
        "platform": req.platform,
        "url": url,
        "affiliate_link": url,
        "shop_id": shop_id,
        "item_id": item_id,
        "is_shortlink": adapter.is_short_affiliate_link(url),
    }
    job = ExtensionJob(
        job_id=job_id,
        job_type="RESOLVE_AND_SCRAPE_LINK",
        status="queued",
        payload_json=json.dumps(job_payload, ensure_ascii=False),
        project_id=project.id,
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    dispatched = await ws_hub.dispatch_job(job.job_id, human_delay=False)

    return {
        "project": project_to_out(project).model_dump(mode="json"),
        "job": job_to_out(job).model_dump(mode="json"),
        "extension_connected": dispatched,
    }


@router.post("/from-product", response_model=ProjectOut)
async def create_project_from_product(
    req: ProjectFromProductCreate,
    db: Session = Depends(get_db),
):
    product = db.query(Product).filter(Product.id == req.product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    if not req.force_new:
        existing_projects = (
            db.query(Project)
            .filter(Project.product_id == product.id)
            .order_by(desc(Project.updated_at), desc(Project.id))
            .all()
        )
        if existing_projects:
            # Prefer the most recent project that already has saved scripts, storyboards, or audio
            chosen = next(
                (
                    p
                    for p in existing_projects
                    if p.storyboard_3shot_json
                    or p.storyboard_multishot_json
                    or p.custom_script
                    or p.audio_path
                    or p.srt_content
                ),
                existing_projects[0],
            )
            changed = False
            if product.affiliate_link_shopee and not chosen.affiliate_link_shopee:
                chosen.affiliate_link_shopee = product.affiliate_link_shopee
                changed = True
            if product.affiliate_link_fb and not chosen.affiliate_link_fb:
                chosen.affiliate_link_fb = product.affiliate_link_fb
                changed = True
            if product.affiliate_sub_id_1 and not chosen.affiliate_sub_id_1:
                chosen.affiliate_sub_id_1 = product.affiliate_sub_id_1
                changed = True
            if product.affiliate_link and not chosen.affiliate_link:
                chosen.affiliate_link = product.affiliate_link
                changed = True
            for asset in product.assets:
                if not asset.project_id:
                    asset.project_id = chosen.id
                    changed = True
            if changed:
                db.commit()
                db.refresh(chosen)
            return project_to_out(chosen)

    product.is_used_in_project = True
    project = Project(
        product_id=product.id,
        name=product.title[:250],
        platform=product.platform,
        entry_mode="offer_fetch",
        auto_pipeline_mode=req.auto_pipeline_mode,
        status="ready_for_script" if product.details_fetched else "draft",
        source_input_url=product.product_url,
        affiliate_link=product.affiliate_link,
        affiliate_link_shopee=product.affiliate_link_shopee,
        affiliate_link_fb=product.affiliate_link_fb,
        affiliate_sub_id_1=product.affiliate_sub_id_1,
        audio_mode=req.audio_mode,
        visual_preset=req.visual_preset,
    )
    db.add(project)
    db.commit()
    db.refresh(project)

    # Link existing product assets to this project
    for asset in product.assets:
        if not asset.project_id:
            asset.project_id = project.id
    db.commit()
    db.refresh(project)

    return project_to_out(project)


@router.get("", response_model=list[ProjectOut])
def list_projects(db: Session = Depends(get_db)):
    projects = db.query(Project).order_by(desc(Project.updated_at), desc(Project.id)).all()
    return [project_to_out(p) for p in projects]


@router.get("/tts-voices", response_model=list[TTSVoiceItem])
def get_tts_voices():
    return [TTSVoiceItem(**v) for v in list_thai_voices()]


@router.get("/video-tiers", response_model=list[VideoBudgetTierOut])
def get_video_tiers():
    return [VideoBudgetTierOut(**t) for t in list_video_budget_tiers()]


@router.get("/comfyui-status", response_model=ComfyUIStatusOut)
async def check_comfyui_status(db: Session = Depends(get_db)):
    return ComfyUIStatusOut(**(await get_comfyui_status(db)))


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(project_id: int, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project_to_out(project)


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(project_id: int, req: ProjectUpdate, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    if req.name is not None:
        project.name = req.name
    if req.affiliate_link is not None:
        project.affiliate_link = req.affiliate_link
        if project.product:
            project.product.affiliate_link = req.affiliate_link
    if req.affiliate_link_shopee is not None:
        project.affiliate_link_shopee = req.affiliate_link_shopee.strip() or None
        if project.product:
            project.product.affiliate_link_shopee = project.affiliate_link_shopee
        if project.affiliate_link_shopee and not project.affiliate_link:
            project.affiliate_link = project.affiliate_link_shopee
    if req.affiliate_link_fb is not None:
        project.affiliate_link_fb = req.affiliate_link_fb.strip() or None
        if project.product:
            project.product.affiliate_link_fb = project.affiliate_link_fb
        if project.affiliate_link_fb and not project.affiliate_link:
            project.affiliate_link = project.affiliate_link_fb
    if req.affiliate_sub_id_1 is not None:
        clean_sub1 = sanitize_sub_id(req.affiliate_sub_id_1) or None
        project.affiliate_sub_id_1 = clean_sub1
        if project.product:
            project.product.affiliate_sub_id_1 = clean_sub1
    if req.audio_mode is not None:
        project.audio_mode = req.audio_mode
    if req.visual_preset is not None:
        project.visual_preset = req.visual_preset
    if req.scene_background is not None:
        project.scene_background = req.scene_background.strip() or None
    if req.headline_mode is not None:
        project.headline_mode = (
            req.headline_mode if req.headline_mode in ("per_shot", "independent") else "per_shot"
        )
    if req.independent_headlines is not None:
        project.independent_headlines_json = json.dumps(
            [h.model_dump() for h in req.independent_headlines],
            ensure_ascii=False,
        )
    if req.custom_script is not None:
        project.custom_script = req.custom_script
    if req.storyboard_3shot is not None:
        project.storyboard_3shot_json = json.dumps(req.storyboard_3shot, ensure_ascii=False)
    if req.storyboard_multishot is not None:
        project.storyboard_multishot_json = json.dumps(req.storyboard_multishot, ensure_ascii=False)

    db.commit()
    db.refresh(project)
    return project_to_out(project)


@router.post("/{project_id}/fetch-affiliate-links")
async def fetch_project_affiliate_links(
    project_id: int,
    req: Optional[FetchAffiliateLinksRequest] = Body(default=None),
    db: Session = Depends(get_db),
):
    """Fetch 2 advanced (ขั้นกว่า) Shopee affiliate links (Sub_id 2 = Shopee & FB) for this project."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    product = project.product
    adapter = get_adapter(project.platform)
    shop_id = product.shop_id if product else None
    item_id = product.item_id if product else None
    if not item_id:
        parsed_shop, parsed_item = adapter.parse_ids_from_url(
            (product.product_url if product else None)
            or project.source_input_url
            or project.affiliate_link
            or ""
        )
        shop_id = shop_id or parsed_shop
        item_id = item_id or parsed_item

    if not item_id:
        raise HTTPException(
            status_code=400,
            detail="ยังไม่พบ Item ID ของสินค้า — กรุณาดึงข้อมูลหน้าสินค้าให้สำเร็จก่อน",
        )

    custom_sub1 = sanitize_sub_id(req.sub_id_1) if (req and req.sub_id_1) else ""
    existing_sub1 = sanitize_sub_id(project.affiliate_sub_id_1) if project.affiliate_sub_id_1 else ""
    title_source = (product.title if product else None) or project.name or ""
    sub_id_1 = custom_sub1 or existing_sub1 or await generate_product_sub_id_1(
        title_source, item_id=item_id, db=db
    )

    project.affiliate_sub_id_1 = sub_id_1
    if product:
        product.affiliate_sub_id_1 = sub_id_1

    links_only = bool(req.links_only) if (req and req.links_only is not None) else True

    job_id = f"job_{uuid.uuid4().hex[:12]}"
    payload = {
        "platform": project.platform,
        "item_id": str(item_id),
        "shop_id": str(shop_id) if shop_id else None,
        "product_url": product.product_url if product else project.source_input_url,
        "offer_url": f"https://affiliate.shopee.co.th/offer/product_offer/{item_id}",
        "title": title_source,
        "sub_id_1": sub_id_1,
        "sub_id_2_list": ["Shopee", "FB"],
        "links_only": links_only,
    }
    job = ExtensionJob(
        job_id=job_id,
        job_type="FETCH_AFFILIATE_LINK_AND_GALLERY",
        status="queued",
        payload_json=json.dumps(payload, ensure_ascii=False),
        project_id=project.id,
        product_id=product.id if product else None,
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    dispatched = await ws_hub.dispatch_job(job.job_id, human_delay=False)
    return {
        "status": "queued",
        "extension_connected": dispatched,
        "sub_id_1": sub_id_1,
        "job": job_to_out(job).model_dump(mode="json"),
    }


@router.post("/{project_id}/manual-fallback", response_model=ProjectOut)
async def apply_manual_fallback(
    project_id: int,
    req: ManualFallbackScrapeInput,
    db: Session = Depends(get_db),
):
    """Manual fallback when CAPTCHA blocks automated scraping."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    adapter = get_adapter(project.platform)
    if req.affiliate_link:
        project.affiliate_link = req.affiliate_link.strip()

    product = project.product
    if not product:
        shop_id, item_id = adapter.parse_ids_from_url(req.product_url or req.affiliate_link or "")
        product = Product(
            platform=project.platform,
            item_id=item_id or f"manual_{uuid.uuid4().hex[:8]}",
            shop_id=shop_id,
            title=req.title or project.name,
            price=req.price,
            product_url=req.product_url,
            affiliate_link=project.affiliate_link,
            description=req.description,
            gallery_images_json=json.dumps(req.gallery_images, ensure_ascii=False),
            is_used_in_project=True,
            details_fetched=True,
        )
        db.add(product)
        db.flush()
        project.product_id = product.id
    else:
        if req.title:
            product.title = req.title
            project.name = req.title[:250]
        if req.price is not None:
            product.price = req.price
        if req.description:
            product.description = req.description
        if req.product_url:
            product.product_url = req.product_url
        if req.affiliate_link:
            product.affiliate_link = req.affiliate_link
        if req.gallery_images:
            product.gallery_images_json = json.dumps(req.gallery_images, ensure_ascii=False)
            product.cover_image_url = req.gallery_images[0]
        product.details_fetched = True

    if req.title and project.name.startswith("Shopee "):
        project.name = req.title[:250]

    project.status = "ready_for_script"
    project.error_message = None
    db.commit()

    if req.gallery_images:
        await download_gallery_images(db, product, req.gallery_images, project_id=project.id)

    db.refresh(project)
    return project_to_out(project)


async def _save_uploaded_reference_asset(
    project: Project,
    file: UploadFile,
    db: Optional[Session] = None,
) -> ProductAsset:
    """Save an uploaded reference image to project storage and return an unsaved ProductAsset."""
    folder_name, product_dir = get_product_folder_info(project=project, db=db)
    upload_dir = product_dir / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)

    ext = Path(file.filename or "upload.jpg").suffix.lower() or ".jpg"
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        ext = ".jpg"
    filename = f"manual_{uuid.uuid4().hex[:10]}{ext}"
    dest = upload_dir / filename
    content = await file.read()
    dest.write_bytes(content)

    return ProductAsset(
        product_id=project.product_id,
        project_id=project.id,
        source_type="upload",
        local_path=str(dest),
        public_url=f"/storage/products/{folder_name}/uploads/{filename}",
        angle_type="Front Hero Shot",
        clarity_score=10.0,
        is_hero=False,
        is_pinned=True,
        qa_status="passed",
        qa_notes="อัปโหลดภาพอ้างอิงเพิ่มเติมโดยผู้ใช้",
    )


@router.post("/{project_id}/assets/upload", response_model=ProductAssetOut)
async def upload_reference_asset(
    project_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    asset = await _save_uploaded_reference_asset(project, file, db=db)
    db.add(asset)
    db.commit()
    db.refresh(asset)
    return asset_to_out(asset)


@router.post("/{project_id}/assets/upload-batch", response_model=list[ProductAssetOut])
async def upload_reference_assets_batch(
    project_id: int,
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    """Upload multiple reference product images in a single request."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if not files:
        raise HTTPException(status_code=400, detail="No image files provided")

    created_assets: list[ProductAsset] = []
    for file in files:
        asset = await _save_uploaded_reference_asset(project, file, db=db)
        db.add(asset)
        created_assets.append(asset)

    db.commit()
    for asset in created_assets:
        db.refresh(asset)
    return [asset_to_out(asset) for asset in created_assets]


@router.post("/{project_id}/shots/{shot_mode}/{shot_number}/upload-video", response_model=ProductAssetOut)
async def upload_shot_video(
    project_id: int,
    shot_mode: str,
    shot_number: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """Upload user-provided shot video clip (.mp4/.mov) into 02_videos_<plan_type>/shot_XX.mp4."""
    if shot_mode not in ("3shot", "multishot"):
        raise HTTPException(status_code=400, detail="shot_mode must be '3shot' or 'multishot'")

    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    ext = Path(file.filename or "clip.mp4").suffix.lower() or ".mp4"
    if ext not in (".mp4", ".mov", ".m4v", ".webm"):
        raise HTTPException(status_code=400, detail="รองรับเฉพาะไฟล์วิดีโอ .mp4, .mov, .m4v หรือ .webm")

    proj_folder_name, proj_dir = get_project_folder_info(project, db=db)
    vid_dir = proj_dir / f"02_videos_{shot_mode}"
    vid_dir.mkdir(parents=True, exist_ok=True)
    filename = f"shot_{shot_number:02d}{ext}"
    dest = vid_dir / filename

    # Remove previous uploaded video for this shot
    existing = (
        db.query(ProductAsset)
        .filter(
            ProductAsset.project_id == project.id,
            ProductAsset.source_type == "shot_video",
            ProductAsset.shot_mode == shot_mode,
            ProductAsset.shot_number == shot_number,
        )
        .all()
    )
    for old in existing:
        if old.local_path and Path(old.local_path).exists() and Path(old.local_path) != dest:
            try:
                Path(old.local_path).unlink()
            except Exception:
                pass
        db.delete(old)

    dest.write_bytes(await file.read())

    asset = ProductAsset(
        product_id=project.product_id,
        project_id=project.id,
        source_type="shot_video",
        local_path=str(dest),
        public_url=f"/storage/projects/{proj_folder_name}/02_videos_{shot_mode}/{filename}",
        angle_type=f"{shot_mode} Video Shot {shot_number}",
        clarity_score=10.0,
        is_hero=False,
        is_pinned=True,
        qa_status="passed",
        qa_notes="อัปโหลดคลิปวิดีโอสำหรับตัดต่อ",
        shot_mode=shot_mode,
        shot_number=shot_number,
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)
    return asset_to_out(asset)


def _handle_quota_exception(db: Session, project: Project, exc: InsufficientCreditsOrQuotaError) -> JSONResponse:
    project.status = "quota_blocked"
    project.error_message = exc.message
    db.commit()
    return JSONResponse(
        status_code=exc.http_status,
        content={
            "code": exc.code,
            "step": exc.step,
            "detail": exc.message,
            "can_fallback_prompt_only": True,
        },
    )


@router.post("/{project_id}/shots/{shot_mode}/{shot_number}/upload-keyframe", response_model=ProductAssetOut)
async def upload_shot_keyframe(
    project_id: int,
    shot_mode: str,
    shot_number: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """Upload user-generated 9:16 keyframe image from Gemini app into a specific shot."""
    if shot_mode not in ("3shot", "multishot"):
        raise HTTPException(status_code=400, detail="shot_mode must be '3shot' or 'multishot'")

    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    folder_name, product_dir = get_product_folder_info(project=project, db=db)
    kf_dir = product_dir / f"keyframes_{shot_mode}"
    kf_dir.mkdir(parents=True, exist_ok=True)

    ext = Path(file.filename or "keyframe.png").suffix.lower() or ".png"
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        ext = ".png"
    filename = f"shot_{shot_number:02d}_{uuid.uuid4().hex[:8]}{ext}"
    dest = kf_dir / filename
    dest.write_bytes(await file.read())

    # Replace previous uploaded/generated keyframe for this exact shot
    existing = (
        db.query(ProductAsset)
        .filter(
            ProductAsset.project_id == project.id,
            ProductAsset.source_type == "generated_keyframe",
            ProductAsset.shot_mode == shot_mode,
            ProductAsset.shot_number == shot_number,
        )
        .all()
    )
    for old in existing:
        db.delete(old)

    asset = ProductAsset(
        product_id=project.product_id,
        project_id=project.id,
        source_type="generated_keyframe",
        local_path=str(dest),
        public_url=f"/storage/products/{folder_name}/keyframes_{shot_mode}/{filename}",
        angle_type=f"{shot_mode} Shot {shot_number}",
        clarity_score=10.0,
        is_hero=False,
        is_pinned=True,
        qa_status="passed",
        qa_notes="อัปโหลดภาพที่เจนเองจากแอป Gemini",
        shot_mode=shot_mode,
        shot_number=shot_number,
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)
    return asset_to_out(asset)


@router.post("/{project_id}/shots/{shot_mode}/{shot_number}/upload-video", response_model=ProductAssetOut)
async def upload_shot_video(
    project_id: int,
    shot_mode: str,
    shot_number: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """Upload user-provided shot video clip (.mp4/.mov) into 02_videos_<plan_type>/shot_XX.mp4."""
    if shot_mode not in ("3shot", "multishot"):
        raise HTTPException(status_code=400, detail="shot_mode must be '3shot' or 'multishot'")

    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    ext = Path(file.filename or "clip.mp4").suffix.lower() or ".mp4"
    if ext not in (".mp4", ".mov", ".m4v", ".webm"):
        raise HTTPException(status_code=400, detail="รองรับเฉพาะไฟล์วิดีโอ .mp4, .mov, .m4v หรือ .webm")

    proj_folder_name, proj_dir = get_project_folder_info(project, db=db)
    vid_dir = proj_dir / f"02_videos_{shot_mode}"
    vid_dir.mkdir(parents=True, exist_ok=True)
    filename = f"shot_{shot_number:02d}{ext}"
    dest = vid_dir / filename

    # Remove previous uploaded video for this shot
    existing = (
        db.query(ProductAsset)
        .filter(
            ProductAsset.project_id == project.id,
            ProductAsset.source_type == "shot_video",
            ProductAsset.shot_mode == shot_mode,
            ProductAsset.shot_number == shot_number,
        )
        .all()
    )
    for old in existing:
        if old.local_path and Path(old.local_path).exists() and Path(old.local_path) != dest:
            try:
                Path(old.local_path).unlink()
            except Exception:
                pass
        db.delete(old)

    dest.write_bytes(await file.read())

    asset = ProductAsset(
        product_id=project.product_id,
        project_id=project.id,
        source_type="shot_video",
        local_path=str(dest),
        public_url=f"/storage/projects/{proj_folder_name}/02_videos_{shot_mode}/{filename}",
        angle_type=f"{shot_mode} Video Shot {shot_number}",
        clarity_score=10.0,
        is_hero=False,
        is_pinned=True,
        qa_status="passed",
        qa_notes="อัปโหลดคลิปวิดีโอสำหรับตัดต่อ",
        shot_mode=shot_mode,
        shot_number=shot_number,
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)
    return asset_to_out(asset)


async def _run_phase2_action(
    db: Session,
    project: Project,
    action_name: str,
    initial_status: str,
    coro_fn: Callable[[], Awaitable[None]],
):
    print(f"[API][Phase2] START {action_name} (project_id={project.id})", flush=True)
    project.status = initial_status
    project.error_message = None
    db.commit()

    try:
        await coro_fn()
        db.refresh(project)
        out = project_to_out(project)
        await ws_hub.broadcast_dashboard({"event": "project_updated", "project": out.model_dump(mode="json")})
        print(f"[API][Phase2] DONE {action_name} (project_id={project.id})", flush=True)
        return out
    except InsufficientCreditsOrQuotaError as exc:
        print(f"[API][Phase2] QUOTA_BLOCKED {action_name} (project_id={project.id}): {exc.message}", flush=True)
        return _handle_quota_exception(db, project, exc)
    except ValueError as exc:
        print(f"[API][Phase2] BAD_REQUEST {action_name} (project_id={project.id}): {exc}", flush=True)
        project.status = "error"
        project.error_message = str(exc)
        db.commit()
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        print(f"[API][Phase2] ERROR {action_name} (project_id={project.id}): {exc}", flush=True)
        traceback.print_exc()
        project.status = "error"
        project.error_message = str(exc)
        db.commit()
        raise HTTPException(status_code=500, detail=str(exc))


@router.post("/{project_id}/run-research", response_model=ProjectOut)
async def trigger_research_and_audit(
    project_id: int,
    prompt_only: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    is_prompt_only = prompt_only or get_execution_mode(db) == "prompt_only"

    async def _work():
        await run_web_research(db, project, skip_grounding=is_prompt_only)
        await run_visual_audit(db, project, allow_heuristic_fallback=is_prompt_only)
        project.status = "ready_for_script"
        db.commit()

    return await _run_phase2_action(db, project, "run-research", "researching", _work)


@router.post("/{project_id}/suggest-scene-background", response_model=SuggestSceneBackgroundOut)
async def trigger_suggest_scene_background(
    project_id: int,
    req: Optional[SuggestSceneBackgroundRequest] = Body(default=None),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    res = await suggest_scene_background(db, project, force=bool(req.force) if req else True)
    db.refresh(project)
    return SuggestSceneBackgroundOut(
        scene_background=res["scene_background"],
        reason=res.get("reason", ""),
        source=res.get("source", "ai"),
        presets=res.get("presets", []),
        project=project_to_out(project),
    )


@router.post("/{project_id}/run-director", response_model=ProjectOut)
async def trigger_director_script(project_id: int, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    async def _work():
        await run_director_engine(db, project)

    return await _run_phase2_action(db, project, "run-director", "scripting", _work)


@router.post("/{project_id}/run-phase2", response_model=ProjectOut)
async def trigger_full_phase2(
    project_id: int,
    prompt_only: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    is_prompt_only = prompt_only or get_execution_mode(db) == "prompt_only"

    async def _work():
        await run_web_research(db, project, skip_grounding=is_prompt_only)
        await run_visual_audit(db, project, allow_heuristic_fallback=is_prompt_only)
        project.status = "scripting"
        db.commit()
        await run_director_engine(db, project)

    return await _run_phase2_action(db, project, "run-phase2", "researching", _work)


@router.post("/{project_id}/draft-custom-script", response_model=ProjectOut)
async def trigger_draft_custom_script(
    project_id: int,
    req: DraftCustomScriptRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    async def _work():
        await draft_custom_script_with_gemini(
            db,
            project,
            style=req.style,
            length_hint=req.length_hint,
            notes=req.notes,
        )

    return await _run_phase2_action(db, project, "draft-custom-script", "scripting", _work)


@router.post("/{project_id}/generate-from-custom-script", response_model=ProjectOut)
async def trigger_custom_script_generation(
    project_id: int,
    req: CustomScriptGenerateRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    async def _work():
        await generate_storyboards_from_custom_script(db, project, req.custom_script)

    return await _run_phase2_action(db, project, "generate-from-custom-script", "scripting", _work)


@router.post("/{project_id}/generate-keyframes", response_model=ProjectOut)
async def trigger_generate_keyframes(
    project_id: int,
    req: GenerateKeyframesRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    if get_execution_mode(db) == "prompt_only":
        raise HTTPException(
            status_code=400,
            detail="ขณะนี้เปิดโหมด Prompt-Only อยู่ — กรุณาคัดลอกชุด Prompt ไปเจนในแอป Gemini หรือเปลี่ยนโหมดใน 'ตั้งค่า API & โหมดทำงาน'",
        )

    shot_mode = req.shot_mode if req.shot_mode in ("3shot", "multishot") else "3shot"

    async def _work():
        await generate_keyframes_for_mode(db, project, shot_mode=shot_mode)
        project.status = "ready_for_script"
        db.commit()

    return await _run_phase2_action(db, project, f"generate-keyframes-{shot_mode}", "rendering", _work)


@router.post("/{project_id}/shots/{shot_mode}/{shot_number}/regenerate", response_model=ProjectOut)
async def trigger_regenerate_shot(
    project_id: int,
    shot_mode: str,
    shot_number: int,
    req: RegenerateShotRequest = RegenerateShotRequest(),
    db: Session = Depends(get_db),
):
    if shot_mode not in ("3shot", "multishot"):
        raise HTTPException(status_code=400, detail="shot_mode must be '3shot' or 'multishot'")

    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    qa_feedback = req.qa_feedback
    if not qa_feedback:
        prev = (
            db.query(ProductAsset)
            .filter(
                ProductAsset.project_id == project.id,
                ProductAsset.source_type == "generated_keyframe",
                ProductAsset.shot_mode == shot_mode,
                ProductAsset.shot_number == shot_number,
            )
            .first()
        )
        if prev and prev.qa_status == "warning" and prev.qa_notes:
            qa_feedback = prev.qa_notes

    async def _work():
        await generate_single_shot_keyframe(
            db, project, shot_mode=shot_mode, shot_number=shot_number, qa_feedback=qa_feedback
        )
        project.status = "ready_for_script"
        db.commit()

    return await _run_phase2_action(
        db, project, f"regenerate-{shot_mode}-shot-{shot_number}", "rendering", _work
    )


@router.post("/{project_id}/generate-videos", response_model=ProjectOut)
async def trigger_generate_videos(
    project_id: int,
    req: GenerateShotVideosRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    async def _work():
        await generate_videos_for_mode(
            db=db,
            project=project,
            shot_mode=req.shot_mode,
            budget_tier=req.budget_tier,
            scope=req.scope,
            video_model_override=req.video_model_override,
        )
        project.status = "ready_for_script"
        db.commit()

    return await _run_phase2_action(
        db, project, f"generate-videos-{req.shot_mode}-{req.budget_tier}", "rendering", _work
    )


@router.post(
    "/{project_id}/shots/{shot_mode}/{shot_number}/generate-video",
    response_model=ProjectOut,
)
async def trigger_generate_single_shot_video(
    project_id: int,
    shot_mode: str,
    shot_number: int,
    req: GenerateSingleShotVideoRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    async def _work():
        await generate_single_shot_video(
            db=db,
            project=project,
            shot_mode=shot_mode,
            shot_number=shot_number,
            budget_tier=req.budget_tier,
            video_model_override=req.video_model_override,
        )
        project.status = "ready_for_script"
        db.commit()

    return await _run_phase2_action(
        db,
        project,
        f"generate-video-{shot_mode}-shot-{shot_number}",
        "rendering",
        _work,
    )


@router.post(
    "/{project_id}/shots/{shot_mode}/{shot_number}/delete",
    response_model=ProjectOut,
)
def delete_project_shot(
    project_id: int,
    shot_mode: str,
    shot_number: int,
    req: Optional[DeleteShotRequest] = Body(default=None),
    db: Session = Depends(get_db),
):
    """Delete a storyboard shot, optionally moving its script/on-screen text to the adjacent shot and renumbering remaining shots/assets."""
    if shot_mode not in ("3shot", "multishot"):
        raise HTTPException(status_code=400, detail="shot_mode must be '3shot' or 'multishot'")

    move_mode = req.move_mode if req else "discard"
    if move_mode not in ("discard", "move_next", "move_prev"):
        raise HTTPException(status_code=400, detail="move_mode must be 'discard', 'move_next', or 'move_prev'")

    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    raw_board = (
        project.storyboard_3shot_json
        if shot_mode == "3shot"
        else project.storyboard_multishot_json
    )
    shots: list[dict] = json.loads(raw_board or "[]") if raw_board else []
    if not shots:
        raise HTTPException(status_code=400, detail=f"ยังไม่มี Storyboard แบบ {shot_mode}")

    target_idx: Optional[int] = None
    for idx, s in enumerate(shots):
        num = int(s.get("shot_number") or (idx + 1))
        if num == shot_number:
            target_idx = idx
            break

    if target_idx is None:
        raise HTTPException(status_code=404, detail=f"ไม่พบ Shot {shot_number} ในโหมด {shot_mode}")

    removed_shot = shots[target_idx]
    removed_script = str(removed_shot.get("thai_script_line") or "").strip()
    removed_text = str(removed_shot.get("on_screen_text_th") or "").strip()

    def _merge_lines(first: str, second: str, sep: str) -> str:
        parts = [p.strip() for p in (first, second) if p and p.strip()]
        return sep.join(parts)

    if move_mode == "move_next" and target_idx + 1 < len(shots):
        nxt = shots[target_idx + 1]
        if removed_script:
            nxt["thai_script_line"] = _merge_lines(
                removed_script, str(nxt.get("thai_script_line") or ""), " "
            )
        if removed_text:
            nxt["on_screen_text_th"] = _merge_lines(
                removed_text, str(nxt.get("on_screen_text_th") or ""), "\n"
            )
    elif move_mode == "move_prev" and target_idx - 1 >= 0:
        prv = shots[target_idx - 1]
        if removed_script:
            prv["thai_script_line"] = _merge_lines(
                str(prv.get("thai_script_line") or ""), removed_script, " "
            )
        if removed_text:
            prv["on_screen_text_th"] = _merge_lines(
                str(prv.get("on_screen_text_th") or ""), removed_text, "\n"
            )

    old_nums = [int(s.get("shot_number") or (i + 1)) for i, s in enumerate(shots)]
    shots.pop(target_idx)
    old_nums.pop(target_idx)

    old_to_new: dict[int, int] = {}
    for new_num, (old_num, s) in enumerate(zip(old_nums, shots), start=1):
        s["shot_number"] = new_num
        old_to_new[old_num] = new_num

    serialized = json.dumps(shots, ensure_ascii=False)
    if shot_mode == "3shot":
        project.storyboard_3shot_json = serialized
    else:
        project.storyboard_multishot_json = serialized

    # Sync generated_keyframe & shot_video assets for deleted / shifted shot numbers
    shot_assets = (
        db.query(ProductAsset)
        .filter(
            ProductAsset.project_id == project.id,
            ProductAsset.shot_mode == shot_mode,
            ProductAsset.source_type.in_(["generated_keyframe", "shot_video"]),
        )
        .all()
    )

    temp_renames: list[tuple[ProductAsset, Path, int]] = []
    for asset in shot_assets:
        old_num = int(asset.shot_number or 0)
        if old_num == shot_number:
            if asset.source_type == "shot_video" and asset.local_path:
                p = Path(asset.local_path)
                if p.exists():
                    try:
                        p.unlink()
                    except Exception:
                        pass
            db.delete(asset)
        elif old_num in old_to_new:
            new_num = old_to_new[old_num]
            if new_num != old_num:
                asset.shot_number = new_num
                if asset.source_type == "shot_video" and asset.local_path:
                    p = Path(asset.local_path)
                    if p.exists():
                        tmp_path = p.with_name(f".tmp_renum_{asset.id}_{p.name}")
                        p.rename(tmp_path)
                        temp_renames.append((asset, tmp_path, new_num))

    proj_folder_name, _ = get_project_folder_info(project, db=db)
    for asset, tmp_path, new_num in temp_renames:
        ext = tmp_path.suffix.lower() or ".mp4"
        final_name = f"shot_{new_num:02d}{ext}"
        final_path = tmp_path.with_name(final_name)
        tmp_path.rename(final_path)
        asset.local_path = str(final_path)
        asset.public_url = f"/storage/projects/{proj_folder_name}/02_videos_{shot_mode}/{final_name}"
        asset.angle_type = f"{shot_mode} Video Shot {new_num}"

    db.commit()
    db.refresh(project)
    return project_to_out(project)


@router.post("/{project_id}/prepare-tts-script", response_model=PrepareTTSScriptOut)
def trigger_prepare_tts_script(
    project_id: int,
    req: PrepareTTSScriptRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    raw_sentences = prepare_tts_sentences(project, shot_mode=req.shot_mode)
    if not raw_sentences:
        raise HTTPException(
            status_code=400,
            detail="ยังไม่มีบทพากย์ภาษาไทยในโหมดที่เลือก — กรุณารันเขียนบท หรือพิมพ์ใน Custom Script ก่อน",
        )
    items = [TTSSentenceItem(**s) for s in raw_sentences]
    return PrepareTTSScriptOut(
        shot_mode=req.shot_mode,
        sentences=items,
        full_text="\n".join(s.text for s in items),
    )


@router.post("/{project_id}/generate-tts", response_model=ProjectOut)
async def trigger_generate_tts(
    project_id: int,
    req: GenerateTTSRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    try:
        result = await generate_project_tts_and_srt(
            db=db,
            project=project,
            shot_mode=req.shot_mode,
            voice=req.voice,
            rate=req.rate,
            script_override=req.script_override,
            sentences=[s.model_dump() for s in req.sentences] if req.sentences else None,
        )
        db.refresh(project)
        out = project_to_out(project)
        out.tts_notice = result.get("tts_notice")
        await ws_hub.broadcast_dashboard({"event": "project_updated", "project": out.model_dump(mode="json")})
        return out
    except InsufficientCreditsOrQuotaError as exc:
        return _handle_quota_exception(db, project, exc)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"สร้างเสียงพากย์ไม่สำเร็จ: {exc}")


@router.patch("/{project_id}/srt", response_model=ProjectOut)
def update_project_srt(
    project_id: int,
    req: UpdateSrtRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    project.srt_content = req.srt_content
    _, proj_dir = get_project_folder_info(project, db=db)
    srt_path = proj_dir / "subtitles_th.srt"
    save_srt_utf8_bom(srt_path, req.srt_content)
    db.commit()
    db.refresh(project)
    return project_to_out(project)


@router.post("/{project_id}/fetch-affiliate-links")
async def fetch_project_affiliate_links(
    project_id: int,
    req: Optional[FetchAffiliateLinksRequest] = Body(default=None),
    db: Session = Depends(get_db),
):
    """Fetch 2 advanced (ขั้นกว่า) Shopee affiliate links (Sub_id 2 = Shopee & FB) for this project."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    product = project.product
    adapter = get_adapter(project.platform)
    shop_id = product.shop_id if product else None
    item_id = product.item_id if product else None
    if not item_id:
        parsed_shop, parsed_item = adapter.parse_ids_from_url(
            (product.product_url if product else None)
            or project.source_input_url
            or project.affiliate_link
            or ""
        )
        shop_id = shop_id or parsed_shop
        item_id = item_id or parsed_item

    if not item_id:
        raise HTTPException(
            status_code=400,
            detail="ยังไม่พบ Item ID ของสินค้า — กรุณาดึงข้อมูลหน้าสินค้าให้สำเร็จก่อน",
        )

    custom_sub1 = sanitize_sub_id(req.sub_id_1) if (req and req.sub_id_1) else ""
    existing_sub1 = sanitize_sub_id(project.affiliate_sub_id_1) if project.affiliate_sub_id_1 else ""
    title_source = (product.title if product else None) or project.name or ""
    sub_id_1 = custom_sub1 or existing_sub1 or await generate_product_sub_id_1(
        title_source, item_id=item_id, db=db
    )

    project.affiliate_sub_id_1 = sub_id_1
    if product:
        product.affiliate_sub_id_1 = sub_id_1

    links_only = bool(req.links_only) if (req and req.links_only is not None) else True

    job_id = f"job_{uuid.uuid4().hex[:12]}"
    payload = {
        "platform": project.platform,
        "item_id": str(item_id),
        "shop_id": str(shop_id) if shop_id else None,
        "product_url": product.product_url if product else project.source_input_url,
        "offer_url": f"https://affiliate.shopee.co.th/offer/product_offer/{item_id}",
        "title": title_source,
        "sub_id_1": sub_id_1,
        "sub_id_2_list": ["Shopee", "FB"],
        "links_only": links_only,
    }
    job = ExtensionJob(
        job_id=job_id,
        job_type="FETCH_AFFILIATE_LINK_AND_GALLERY",
        status="queued",
        payload_json=json.dumps(payload, ensure_ascii=False),
        project_id=project.id,
        product_id=product.id if product else None,
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    dispatched = await ws_hub.dispatch_job(job.job_id, human_delay=False)
    return {
        "status": "queued",
        "extension_connected": dispatched,
        "sub_id_1": sub_id_1,
        "job": job_to_out(job).model_dump(mode="json"),
    }


@router.post("/{project_id}/export", response_model=ExportPackOut)
def trigger_export_pack(project_id: int, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    try:
        result = export_project_pack(db, project)
        return ExportPackOut(**result)
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Export ไม่สำเร็จ: {exc}")


@router.get("/{project_id}/export-zip")
def download_export_zip(project_id: int, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    result = export_project_pack(db, project)
    zip_path = Path(result["zip_path"])
    if not zip_path.exists():
        raise HTTPException(status_code=404, detail="Zip archive not found")

    return FileResponse(
        path=str(zip_path),
        media_type="application/zip",
        filename=zip_path.name,
    )


@router.post("/{project_id}/render-video", response_model=RenderVideoOut)
async def trigger_render_video(
    project_id: int,
    req: RenderVideoRequest,
    db: Session = Depends(get_db),
):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    try:
        result = await render_project_video(
            db=db,
            project=project,
            shot_mode=req.shot_mode,
            bgm_filename=req.bgm_filename,
            bgm_volume=req.bgm_volume,
            include_headline=req.include_headline,
            headline_position=req.headline_position,
            headline_mode=req.headline_mode,
            independent_headlines=[h.model_dump() for h in req.independent_headlines]
            if req.independent_headlines is not None
            else None,
            sync_duration_to_voiceover=req.sync_duration_to_voiceover,
            include_subtitles=req.include_subtitles,
            include_voiceover=req.include_voiceover,
            keep_original_audio=req.keep_original_audio,
            original_audio_volume=req.original_audio_volume,
            headline_style=req.headline_style.model_dump() if req.headline_style else None,
            subtitle_style=req.subtitle_style.model_dump() if req.subtitle_style else None,
        )
        db.refresh(project)
        out = project_to_out(project)
        await ws_hub.broadcast_dashboard({"event": "project_updated", "project": out.model_dump(mode="json")})
        return RenderVideoOut(**result)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"ตัดต่อวิดีโอไม่สำเร็จ: {exc}")


@router.get("/{project_id}/download-video/{shot_mode}")
def download_rendered_video(
    project_id: int,
    shot_mode: str,
    asset_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    if shot_mode not in ("3shot", "multishot"):
        raise HTTPException(status_code=400, detail="shot_mode must be '3shot' or 'multishot'")
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    video_path: Optional[Path] = None
    query = db.query(ProductAsset).filter(
        ProductAsset.project_id == project.id,
        ProductAsset.source_type == "final_video",
        ProductAsset.shot_mode == shot_mode,
    )
    if asset_id is not None:
        asset = query.filter(ProductAsset.id == asset_id).first()
        if asset:
            video_path = resolve_asset_path(asset.local_path, asset.public_url)

    if not video_path or not video_path.exists():
        latest_asset = query.order_by(ProductAsset.id.desc()).first()
        if latest_asset:
            video_path = resolve_asset_path(latest_asset.local_path, latest_asset.public_url)

    if not video_path or not video_path.exists():
        legacy_path = (
            settings.storage_path
            / "projects"
            / f"project_{project.id}"
            / "05_final_video"
            / f"final_{shot_mode}_9x16.mp4"
        )
        if legacy_path.exists():
            video_path = legacy_path

    if not video_path or not video_path.exists():
        raise HTTPException(status_code=404, detail="ยังไม่ได้ Render วิดีโอสำหรับแผนนี้")

    return FileResponse(
        path=str(video_path),
        media_type="video/mp4",
        filename=video_path.name,
    )


@router.post("/{project_id}/open-images-folder", response_model=OpenFolderOut)
def open_project_images_folder(project_id: int, db: Session = Depends(get_db)):
    """Open the local / Google Drive folder containing downloaded product reference images."""
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    folder_name, target_dir = get_product_folder_info(project=project, db=db)
    opened = open_folder_in_os(target_dir)
    path_str = str(target_dir.resolve())
    low = path_str.lower()
    is_google_drive = ("my drive" in low) or ("googledrive" in low) or ("google drive" in low)
    return OpenFolderOut(
        ok=True,
        opened=opened,
        folder_name=folder_name,
        folder_path=path_str,
        is_google_drive=is_google_drive,
        message=(
            f"เปิดโฟลเดอร์ Google Drive แล้ว: {folder_name}"
            if opened and is_google_drive
            else f"เปิดโฟลเดอร์แล้ว: {folder_name}"
            if opened
            else f"ไม่สามารถเปิดหน้าต่างอัตโนมัติ Path: {path_str}"
        ),
    )
