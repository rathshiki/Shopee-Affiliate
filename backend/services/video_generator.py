import asyncio
import base64
import json
import time
from pathlib import Path
from typing import Any, Optional

import httpx
from google.genai import types
from sqlalchemy.orm import Session

from backend.config import resolve_asset_path, settings
from backend.models import ProductAsset, Project
from backend.services.storage_paths import get_project_folder_info
from backend.services.comfyui_service import generate_video_via_comfyui
from backend.services.gemini_client import (
    InsufficientCreditsOrQuotaError,
    classify_gemini_error,
    get_genai_client,
)
from backend.services.gemini_keyframes import (
    _collect_reference_images,
    build_global_visual_bible,
)
from backend.services.settings_service import get_effective_settings

THB_PER_USD = 34.0

VIDEO_BUDGET_TIERS: list[dict[str, Any]] = [
    {
        "id": "comfyui_wan21_fast",
        "label": "ฟรี 0฿ • Pinokio ComfyUI (Wan 2.1 Fast • 12 Steps)",
        "tier_group": "local_free",
        "provider": "comfyui_local",
        "model_id": "wan2.1-i2v-14b-480p-Q4_K_M.gguf",
        "requires_key_type": "none",
        "est_usd_per_sec": 0.0,
        "est_thb_per_5s": 0.0,
        "description": "ฟรี 0 บาท! เปิด Pinokio ComfyUI บนการ์ดจอ RTX 3080 ของเครื่องนี้อัตโนมัติ (Wan 2.1 I2V GGUF 12 steps เร็วสุด)",
    },
    {
        "id": "comfyui_wan21_quality",
        "label": "ฟรี 0฿ • Pinokio ComfyUI (Wan 2.1 Quality • 20 Steps)",
        "tier_group": "local_free",
        "provider": "comfyui_local",
        "model_id": "wan2.1-i2v-14b-480p-Q4_K_M.gguf",
        "requires_key_type": "none",
        "est_usd_per_sec": 0.0,
        "est_thb_per_5s": 0.0,
        "description": "ฟรี 0 บาท! เปิด Pinokio ComfyUI บนเครื่องนี้อัตโนมัติ (Wan 2.1 I2V GGUF 20 steps คมนิ่งสมจริงสูงสุด)",
    },
    {
        "id": "fal_wan_budget",
        "label": "ประหยัดสุด • Wan 2.2 (fal.ai)",
        "tier_group": "budget",
        "provider": "fal_ai",
        "model_id": "fal-ai/wan/v2.2-a14b/image-to-video",
        "requires_key_type": "fal_api_key",
        "est_usd_per_sec": 0.04,
        "est_thb_per_5s": round(0.04 * 5 * THB_PER_USD, 1),
        "description": "ประหยัดที่สุด (~7฿/ช็อต 5 วิ) เหมาะกับเทสหลายสินค้า เน้นกล้องขยับนุ่มๆ (ใช้ FAL_API_KEY)",
    },
    {
        "id": "fal_hailuo_balanced",
        "label": "สมดุลคุ้มค่า • Hailuo 02 Standard (fal.ai)",
        "tier_group": "balanced",
        "provider": "fal_ai",
        "model_id": "fal-ai/minimax/hailuo-02/standard/image-to-video",
        "requires_key_type": "fal_api_key",
        "est_usd_per_sec": 0.045,
        "est_thb_per_5s": round(0.045 * 5 * THB_PER_USD, 1),
        "description": "เคลื่อนไหวลื่นและนิ่ง (~8฿/ช็อต 5 วิ) คุ้มมากสำหรับคลิปป้ายยา (ใช้ FAL_API_KEY)",
    },
    {
        "id": "veo_fast",
        "label": "Google คีย์เดียวจบ • Veo 3.1 Fast",
        "tier_group": "balanced",
        "provider": "google_genai",
        "model_id": "veo-3.1-fast-generate-preview",
        "requires_key_type": "gemini_api_key",
        "est_usd_per_sec": 0.10,
        "est_thb_per_5s": round(0.10 * 5 * THB_PER_USD, 1),
        "description": "ใช้ GEMINI_API_KEY เดิมได้เลย (~17฿/ช็อต 5 วิ) สมจริง คุม 9:16 ตรงปกดี",
    },
    {
        "id": "fal_kling_pro",
        "label": "พรีเมียมสมจริง • Kling 2.1 Pro (fal.ai)",
        "tier_group": "premium",
        "provider": "fal_ai",
        "model_id": "fal-ai/kling-video/v2.1/pro/image-to-video",
        "requires_key_type": "fal_api_key",
        "est_usd_per_sec": 0.14,
        "est_thb_per_5s": round(0.14 * 5 * THB_PER_USD, 1),
        "description": "ฟิสิกส์มือหยิบจับและตัวอักษรคมชัด (~24฿/ช็อต 5 วิ) (ใช้ FAL_API_KEY)",
    },
    {
        "id": "veo_standard",
        "label": "Google พรีเมียม • Veo 3.1 Standard",
        "tier_group": "premium",
        "provider": "google_genai",
        "model_id": "veo-3.1-generate-preview",
        "requires_key_type": "gemini_api_key",
        "est_usd_per_sec": 0.40,
        "est_thb_per_5s": round(0.40 * 5 * THB_PER_USD, 1),
        "description": "คุณภาพสูงสุดของ Google Veo (~68฿/ช็อต 5 วิ) (ใช้ GEMINI_API_KEY)",
    },
]

_TIER_MAP = {t["id"]: t for t in VIDEO_BUDGET_TIERS}


def list_video_budget_tiers() -> list[dict[str, Any]]:
    return VIDEO_BUDGET_TIERS


async def _resolve_shot_conditioning_image(
    db: Session,
    project: Project,
    shot_mode: str,
    shot_number: int,
) -> tuple[bytes, str, str]:
    """Return (image_bytes, mime_type, source_label) preferring the shot's 9:16 keyframe."""
    kf = (
        db.query(ProductAsset)
        .filter(
            ProductAsset.project_id == project.id,
            ProductAsset.source_type == "generated_keyframe",
            ProductAsset.shot_mode == shot_mode,
            ProductAsset.shot_number == shot_number,
        )
        .first()
    )
    if kf:
        resolved_kf = resolve_asset_path(kf.local_path, kf.public_url)
        if resolved_kf and resolved_kf.exists():
            raw = resolved_kf.read_bytes()
            mime = "image/png" if resolved_kf.suffix.lower() == ".png" else "image/jpeg"
            return raw, mime, f"Keyframe Shot {shot_number}"

    _, ref_items = await _collect_reference_images(db, project, limit=1)
    if ref_items:
        return ref_items[0][1], "image/jpeg", "Hero Product Reference"

    raise ValueError(
        f"ไม่พบภาพ Keyframe ของ Shot {shot_number} หรือภาพสินค้าอ้างอิง — "
        "กรุณาเจนหรืออัปโหลดภาพ Keyframe ก่อนสั่งเจนวิดีโอ"
    )


def _extract_google_video_bytes(client: Any, operation: Any) -> Optional[bytes]:
    resp = getattr(operation, "response", None) or getattr(operation, "result", None)
    if not resp:
        return None
    videos = getattr(resp, "generated_videos", None) or []
    if not videos:
        return None
    vid_obj = getattr(videos[0], "video", None)
    if not vid_obj:
        return None
    if getattr(vid_obj, "video_bytes", None):
        return bytes(vid_obj.video_bytes)
    try:
        downloaded = client.files.download(file=vid_obj)
        if isinstance(downloaded, (bytes, bytearray)):
            return bytes(downloaded)
    except Exception:
        pass
    if getattr(vid_obj, "video_bytes", None):
        return bytes(vid_obj.video_bytes)
    return None


async def _generate_video_google_genai(
    db: Session,
    model_id: str,
    prompt: str,
    image_bytes: bytes,
    mime_type: str,
    duration_sec: float,
) -> bytes:
    client = get_genai_client(db)
    dur_int = max(4, min(8, int(round(duration_sec))))

    def _run_sync() -> bytes:
        # Handle newer Gemini Omni Interactions route if configured explicitly
        if "omni" in model_id.lower() and hasattr(client, "interactions"):
            b64_img = base64.b64encode(image_bytes).decode("ascii")
            interaction = client.interactions.create(
                model=model_id,
                input=[
                    {"type": "text", "text": prompt},
                    {"type": "image", "data": b64_img, "mime_type": mime_type},
                ],
            )
            outputs = getattr(interaction, "outputs", None) or []
            for out in outputs:
                data = getattr(out, "data", None)
                otype = str(getattr(out, "type", "") or "").lower()
                if data and ("video" in otype or otype.startswith("video/")):
                    return base64.b64decode(data) if isinstance(data, str) else bytes(data)
            raise ValueError(f"โมเดล {model_id} ไม่ได้ส่งข้อมูลวิดีโอกลับมา")

        img_input = types.Image(image_bytes=image_bytes, mime_type=mime_type)
        try:
            op = client.models.generate_videos(
                model=model_id,
                prompt=prompt,
                image=img_input,
                config=types.GenerateVideosConfig(
                    aspect_ratio="9:16",
                    duration_seconds=dur_int,
                    generate_audio=False,
                ),
            )
        except TypeError:
            op = client.models.generate_videos(
                model=model_id,
                prompt=prompt,
                image=img_input,
                config=types.GenerateVideosConfig(aspect_ratio="9:16"),
            )

        deadline = time.time() + 240
        while not getattr(op, "done", False):
            if time.time() > deadline:
                raise TimeoutError(f"การสร้างวิดีโอด้วย {model_id} ใช้เวลานานเกิน 4 นาที")
            time.sleep(5)
            op = client.operations.get(op)

        if getattr(op, "error", None):
            raise RuntimeError(str(op.error))

        vid_bytes = _extract_google_video_bytes(client, op)
        if not vid_bytes:
            raise ValueError(
                f"โมเดล {model_id} สร้างงานเสร็จแต่ไม่ได้ส่งไฟล์วิดีโอกลับมา — ลองเช็กสิทธิ์โมเดล Veo ในบัญชีหรือเปลี่ยนระดับงบประมาณ"
            )
        return vid_bytes

    try:
        return await asyncio.to_thread(_run_sync)
    except Exception as exc:
        classified = classify_gemini_error(exc, step="video_generation")
        if classified is not exc:
            raise classified
        raise


async def _generate_video_fal_ai(
    db: Session,
    model_id: str,
    prompt: str,
    image_bytes: bytes,
    mime_type: str,
    duration_sec: float,
) -> bytes:
    cfg = get_effective_settings(db)
    fal_key = cfg.get("fal_api_key", "").strip()
    if not fal_key:
        raise ValueError(
            "ยังไม่ได้ใส่ FAL_API_KEY สำหรับโหมดงบประหยัด/Kling/Hailuo — "
            "เปิด 'ตั้งค่า API & โหมดทำงาน' เพื่อใส่คีย์ fal.ai หรือเลือกตัวเลือก Google Veo (ใช้ GEMINI_API_KEY เดิม) แทน"
        )

    b64 = base64.b64encode(image_bytes).decode("ascii")
    data_uri = f"data:{mime_type};base64,{b64}"
    headers = {
        "Authorization": f"Key {fal_key}",
        "Content-Type": "application/json",
    }

    payload: dict[str, Any] = {
        "prompt": prompt,
        "image_url": data_uri,
        "aspect_ratio": "9:16",
    }
    if "kling" in model_id:
        payload["duration"] = "5" if duration_sec <= 6.5 else "10"

    submit_url = f"https://queue.fal.run/{model_id}"
    async with httpx.AsyncClient(timeout=30.0) as client:
        sub_resp = await client.post(submit_url, headers=headers, json=payload)
        if sub_resp.status_code in (402, 403, 429):
            raise InsufficientCreditsOrQuotaError(
                message=f"เครดิตหรือโควตา fal.ai ไม่เพียงพอ (HTTP {sub_resp.status_code}): {sub_resp.text[:220]}",
                step="video_generation",
                http_status=sub_resp.status_code,
            )
        if sub_resp.status_code == 401:
            raise ValueError("FAL_API_KEY ไม่ถูกต้อง กรุณาตรวจสอบคีย์ในหน้าตั้งค่า")
        if sub_resp.status_code >= 400:
            raise ValueError(f"fal.ai ปฏิเสธคำขอ ({sub_resp.status_code}): {sub_resp.text[:240]}")

        sub_data = sub_resp.json()
        status_url = sub_data.get("status_url")
        response_url = sub_data.get("response_url")
        if not status_url or not response_url:
            # Some fast endpoints return video directly
            vid_url = (sub_data.get("video") or {}).get("url")
            if vid_url:
                dl = await client.get(vid_url, timeout=60.0)
                return dl.content
            raise ValueError("fal.ai ไม่ได้ส่ง status_url กลับมา")

        deadline = time.time() + 240
        while True:
            if time.time() > deadline:
                raise TimeoutError(f"fal.ai ({model_id}) ใช้เวลารอนานเกิน 4 นาที")
            await asyncio.sleep(4)
            st_resp = await client.get(status_url, headers=headers)
            if st_resp.status_code >= 400:
                continue
            st_data = st_resp.json()
            state = st_data.get("status")
            if state == "COMPLETED":
                break
            if state in ("FAILED", "CANCELLED"):
                raise ValueError(f"fal.ai สร้างวิดีโอล้มเหลว: {st_data}")

        res_resp = await client.get(response_url, headers=headers, timeout=30.0)
        if res_resp.status_code >= 400:
            raise ValueError(f"ดึงผลลัพธ์จาก fal.ai ไม่สำเร็จ ({res_resp.status_code})")
        res_data = res_resp.json()
        vid_obj = res_data.get("video") or (res_data.get("data") or {}).get("video") or {}
        vid_url = vid_obj.get("url")
        if not vid_url:
            raise ValueError("ไม่พบ URL ไฟล์วิดีโอในผลลัพธ์จาก fal.ai")

        dl_resp = await client.get(vid_url, timeout=90.0)
        if dl_resp.status_code >= 400 or len(dl_resp.content) < 1024:
            raise ValueError("ดาวน์โหลดไฟล์ .mp4 จาก fal.ai ไม่สำเร็จ")
        return dl_resp.content


async def generate_single_shot_video(
    db: Session,
    project: Project,
    shot_mode: str,
    shot_number: int,
    budget_tier: str = "veo_fast",
    video_model_override: Optional[str] = None,
) -> ProductAsset:
    if shot_mode not in ("3shot", "multishot"):
        raise ValueError("shot_mode must be '3shot' or 'multishot'")

    raw_board = project.storyboard_3shot_json if shot_mode == "3shot" else project.storyboard_multishot_json
    shots = json.loads(raw_board or "[]") if raw_board else []
    target_shot = next((s for s in shots if int(s.get("shot_number", 0)) == shot_number), None)
    if not target_shot:
        raise ValueError(f"ไม่พบ Shot {shot_number} ในแผน {shot_mode} — กรุณาสร้าง Storyboard ก่อน")

    tier = _TIER_MAP.get(budget_tier) or _TIER_MAP["veo_fast"]
    cfg = get_effective_settings(db)
    model_id = (
        (video_model_override or "").strip()
        or (cfg.get("gemini_video_model") if tier["provider"] == "google_genai" and budget_tier == "veo_fast" else "")
        or tier["model_id"]
    )

    img_bytes, mime_type, src_label = await _resolve_shot_conditioning_image(
        db=db,
        project=project,
        shot_mode=shot_mode,
        shot_number=shot_number,
    )
    visual_bible = build_global_visual_bible(project)
    motion_prompt = str(target_shot.get("video_motion_prompt_en") or "").strip()
    if not motion_prompt:
        motion_prompt = "Subtle handheld studio camera push-in, photorealistic commercial lighting."

    full_prompt = (
        f"{motion_prompt}\n"
        f"Context: {visual_bible}\n"
        "Strict Rule: Keep exact product geometry, packaging color, logo, and label text stable without warping or morphing. Vertical 9:16 portrait."
    )
    dur_sec = float(target_shot.get("duration_sec") or 4.0)

    print(
        f"[AI Video] Project #{project.id} {shot_mode} Shot #{shot_number}: provider={tier['provider']}, model={model_id}, cond={src_label}",
        flush=True,
    )

    if tier["provider"] == "comfyui_local":
        steps = 12 if tier["id"] == "comfyui_wan21_fast" else 20
        cfg_val = 5.5 if tier["id"] == "comfyui_wan21_fast" else 6.0
        video_bytes = await generate_video_via_comfyui(
            db=db,
            prompt=full_prompt,
            image_bytes=img_bytes,
            mime_type=mime_type,
            duration_sec=dur_sec,
            steps=steps,
            cfg=cfg_val,
        )
    elif tier["provider"] == "fal_ai":
        video_bytes = await _generate_video_fal_ai(
            db=db,
            model_id=model_id,
            prompt=full_prompt,
            image_bytes=img_bytes,
            mime_type=mime_type,
            duration_sec=dur_sec,
        )
    else:
        video_bytes = await _generate_video_google_genai(
            db=db,
            model_id=model_id,
            prompt=full_prompt,
            image_bytes=img_bytes,
            mime_type=mime_type,
            duration_sec=dur_sec,
        )

    proj_folder_name, proj_dir = get_project_folder_info(project, db=db)
    vid_dir = proj_dir / f"02_videos_{shot_mode}"
    vid_dir.mkdir(parents=True, exist_ok=True)
    filename = f"shot_{shot_number:02d}.mp4"
    dest = vid_dir / filename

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

    dest.write_bytes(video_bytes)

    asset = ProductAsset(
        product_id=project.product_id,
        project_id=project.id,
        source_type="shot_video",
        source_url=model_id,
        local_path=str(dest),
        public_url=f"/storage/projects/{proj_folder_name}/02_videos_{shot_mode}/{filename}",
        angle_type=f"{shot_mode} AI Video Shot {shot_number}",
        clarity_score=10.0,
        is_hero=False,
        is_pinned=True,
        qa_status="passed",
        qa_notes=f"เจนจาก AI ({tier['label']})",
        shot_mode=shot_mode,
        shot_number=shot_number,
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)
    print(
        f"[AI Video] Project #{project.id} {shot_mode} Shot #{shot_number}: DONE ({len(video_bytes)} bytes)",
        flush=True,
    )
    return asset


async def generate_videos_for_mode(
    db: Session,
    project: Project,
    shot_mode: str = "3shot",
    budget_tier: str = "veo_fast",
    scope: str = "all_missing",
    video_model_override: Optional[str] = None,
) -> list[ProductAsset]:
    if shot_mode not in ("3shot", "multishot"):
        raise ValueError("shot_mode must be '3shot' or 'multishot'")

    raw_board = project.storyboard_3shot_json if shot_mode == "3shot" else project.storyboard_multishot_json
    shots = json.loads(raw_board or "[]") if raw_board else []
    if not shots:
        raise ValueError(f"ยังไม่มีแผน {shot_mode} — กรุณาสร้าง Storyboard ก่อน")

    existing_shots = {
        a.shot_number
        for a in db.query(ProductAsset)
        .filter(
            ProductAsset.project_id == project.id,
            ProductAsset.source_type == "shot_video",
            ProductAsset.shot_mode == shot_mode,
        )
        .all()
        if resolve_asset_path(a.local_path, a.public_url)
    }

    target_numbers: list[int] = []
    for idx, shot in enumerate(shots):
        shot_num = int(shot.get("shot_number") or (idx + 1))
        if scope == "hybrid_hook_demo":
            # Only Shot 1 & Shot 2 (and skip if already uploaded/generated)
            if idx < 2 and shot_num not in existing_shots:
                target_numbers.append(shot_num)
        elif scope == "all_missing":
            if shot_num not in existing_shots:
                target_numbers.append(shot_num)
        else:
            target_numbers.append(shot_num)

    if not target_numbers:
        raise ValueError(
            "ไม่มีช็อตที่ต้องเจนเพิ่มในขอบเขตที่เลือก (ช็อตเป้าหมายมีคลิปวิดีโออยู่แล้ว — หากต้องการเจนทับให้เลือก 'เจนใหม่ทับทุกช็อต')"
        )

    results: list[ProductAsset] = []
    for shot_num in target_numbers:
        asset = await generate_single_shot_video(
            db=db,
            project=project,
            shot_mode=shot_mode,
            shot_number=shot_num,
            budget_tier=budget_tier,
            video_model_override=video_model_override,
        )
        results.append(asset)
    return results
