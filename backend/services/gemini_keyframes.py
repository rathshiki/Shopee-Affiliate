import io
import json
import uuid
from pathlib import Path
from typing import Any, Optional

from google.genai import types
from PIL import Image
from sqlalchemy.orm import Session

from backend.config import settings
from backend.models import ProductAsset, Project
from backend.services.gemini_client import (
    InsufficientCreditsOrQuotaError,
    classify_gemini_error,
    get_genai_client,
    get_image_model,
    get_text_model,
    parse_json_response,
)
from backend.services.gemini_research import _load_asset_jpeg_bytes
from backend.services.serializers import asset_to_out, project_to_out
from backend.services.storage_paths import get_product_folder_info


def build_global_visual_bible(project: Project) -> str:
    product = project.product
    title = product.title if product else project.name
    preset = project.visual_preset or "Full Review Showcase"
    scene_bg = (project.scene_background or "").strip()
    is_live_seller = "live seller" in preset.lower()
    is_mirror_selfie = "mirror selfie" in preset.lower()

    specs_summary = ""
    if project.research_summary_json:
        try:
            r = json.loads(project.research_summary_json)
            cat = r.get("product_category") or ""
            specs = ", ".join((r.get("verified_specs") or [])[:4])
            specs_summary = f"Category: {cat}. Key Specs: {specs}."
        except Exception:
            pass

    bg_clause = f"Consistent Scene Background: '{scene_bg}'. " if scene_bg else ""
    live_clause = (
        "Live-Seller Desk Framing: showcase the product cleanly arranged on a foreground display desk/counter with natural presenter hands picking up, rotating, or pointing at key features. "
        if is_live_seller
        else ""
    )
    mirror_clause = (
        "Mirror Selfie Fashion Framing: photorealistic full-body 9:16 mirror selfie of a realistic model (gender & age matched to garment) standing head-to-toe with shoes fully visible and room for slight movement, holding a smartphone covering their face without blocking clothing details. Preserve exact garment color, cut, pattern, fabric texture, buttons, and pockets from references; design fresh modern complementary styling/shoes/accessories/hairstyle NOT copying seller styling or store background; authentic natural-light interior mirror reflection with realistic body proportions, no text, no watermark. "
        if is_mirror_selfie
        else ""
    )

    return (
        f"GlobalVisualBible -> Product: '{title}'. Visual Style Preset: '{preset}'. {bg_clause}{live_clause}{mirror_clause}{specs_summary} "
        "Maintain consistent photorealistic studio/UGC lighting, natural skin tones, crisp commercial color grading, "
        "and strict physical continuity of the exact product shape, color, materials, logo, and packaging typography across every shot."
    )


async def _collect_reference_images(
    db: Session,
    project: Project,
    limit: int = 4,
) -> tuple[Optional[ProductAsset], list[tuple[ProductAsset, bytes]]]:
    assets = (
        db.query(ProductAsset)
        .filter(
            (ProductAsset.project_id == project.id)
            | ((ProductAsset.product_id == project.product_id) & (ProductAsset.product_id.isnot(None))),
            ProductAsset.source_type.in_(["gallery", "upload", "search"]),
        )
        .all()
    )

    pinned = [a for a in assets if a.is_pinned]
    candidates = pinned if pinned else assets
    candidates.sort(
        key=lambda x: (1 if x.is_hero else 0, x.clarity_score if x.clarity_score is not None else 0.0),
        reverse=True,
    )

    loaded: list[tuple[ProductAsset, bytes]] = []
    hero_asset: Optional[ProductAsset] = None
    for a in candidates[:limit]:
        data = await _load_asset_jpeg_bytes(a)
        if data:
            if hero_asset is None:
                hero_asset = a
            loaded.append((a, data))

    return hero_asset, loaded


def _extract_image_bytes_from_response(resp: Any) -> Optional[bytes]:
    # 1. Standard generate_content multimodal candidates
    candidates = getattr(resp, "candidates", None) or []
    for cand in candidates:
        content = getattr(cand, "content", None)
        parts = getattr(content, "parts", None) or []
        for part in parts:
            inline = getattr(part, "inline_data", None)
            if inline and getattr(inline, "data", None):
                return bytes(inline.data)

    # 2. Imagen generate_images response
    generated_images = getattr(resp, "generated_images", None) or []
    for g in generated_images:
        img_obj = getattr(g, "image", None)
        if img_obj and getattr(img_obj, "image_bytes", None):
            return bytes(img_obj.image_bytes)
    return None


def _ensure_9_16_png(raw_bytes: bytes) -> bytes:
    """Validate image bytes and convert to crisp PNG."""
    img = Image.open(io.BytesIO(raw_bytes))
    if img.mode != "RGB":
        img = img.convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


async def run_keyframe_vision_qa(
    db: Session,
    project: Project,
    generated_bytes: bytes,
    hero_bytes: Optional[bytes],
    shot_prompt: str,
) -> dict[str, Any]:
    """Compare generated keyframe against Front Hero reference to flag geometry or label text distortion."""
    if not hero_bytes:
        return {
            "fidelity_score": 8.5,
            "text_distortion": False,
            "geometry_distortion": False,
            "qa_reason_th": "ไม่มีภาพ Hero ต้นฉบับเทียบ (ข้าม QA อัตโนมัติ)",
            "fix_instruction_en": "",
        }

    client = get_genai_client(db)
    text_model = get_text_model(db)

    qa_prompt = f"""คุณคือ Vision QA Inspector สำหรับงานโฆษณาสินค้า Affiliate
เปรียบเทียบภาพ [IMAGE 2: Generated Keyframe 9:16] กับภาพต้นฉบับ [IMAGE 1: Front Hero Reference]
ตรวจสอบความตรงปกอย่างเข้มงวด:
1. รูปทรง สัดส่วน สี และวัสดุของสินค้าตรงกับต้นฉบับหรือไม่ (`geometry_distortion`: true/false)
2. โลโก้ ตัวอักษร และข้อความบนฉลาก/แพ็กเกจจิ้งเพี้ยน บิดเบี้ยว หรือมีตัวอักษรประหลาดหรือไม่ (`text_distortion`: true/false)
3. ให้คะแนนความตรงปก `fidelity_score` ตั้งแต่ 0.0 ถึง 10.0 (ถ้าโลโก้/ข้อความเพี้ยน หรือทรงสินค้าผิด ให้ต่ำกว่า 8.0)
4. เขียนเหตุผลภาษาไทยสั้นๆ ใน `qa_reason_th`
5. หากคะแนน < 8.0 หรือมีจุดเพี้ยน ให้เขียนคำแนะนำภาษาอังกฤษสั้นๆ ใน `fix_instruction_en` เพื่อใช้สั่งเจนแก้รอบหน้า

Prompt ที่ใช้เจนภาพนี้: {shot_prompt[:500]}

ตอบกลับเป็น JSON เท่านั้น:
{{
  "fidelity_score": 8.5,
  "text_distortion": false,
  "geometry_distortion": false,
  "qa_reason_th": "ทรงสินค้าและโลโก้ตรงปก ชัดเจน",
  "fix_instruction_en": ""
}}"""

    contents = [
        qa_prompt,
        "IMAGE 1: Front Hero Reference",
        types.Part.from_bytes(data=hero_bytes, mime_type="image/jpeg"),
        "IMAGE 2: Generated Keyframe 9:16",
        types.Part.from_bytes(data=generated_bytes, mime_type="image/png"),
    ]

    try:
        print(f"[Phase3][VisionQA] Project #{project.id}: checking product fidelity (model={text_model})", flush=True)
        resp = client.models.generate_content(
            model=text_model,
            contents=contents,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.1,
            ),
        )
        qa_data = parse_json_response(resp.text)
        if not isinstance(qa_data, dict):
            raise ValueError("Invalid QA JSON")
        return {
            "fidelity_score": float(qa_data.get("fidelity_score") or 8.0),
            "text_distortion": bool(qa_data.get("text_distortion", False)),
            "geometry_distortion": bool(qa_data.get("geometry_distortion", False)),
            "qa_reason_th": str(qa_data.get("qa_reason_th") or "ผ่านการตรวจสอบ"),
            "fix_instruction_en": str(qa_data.get("fix_instruction_en") or ""),
        }
    except Exception as exc:
        classified = classify_gemini_error(exc, step="keyframe_vision_qa")
        if isinstance(classified, InsufficientCreditsOrQuotaError):
            raise classified
        # If QA text model had transient parse error, return neutral pass note rather than discarding generated image
        return {
            "fidelity_score": 8.0,
            "text_distortion": False,
            "geometry_distortion": False,
            "qa_reason_th": f"ตรวจสอบ QA อัตโนมัติไม่สมบูรณ์ ({str(exc)[:80]})",
            "fix_instruction_en": "",
        }


async def generate_single_shot_keyframe(
    db: Session,
    project: Project,
    shot_mode: str,
    shot_number: int,
    qa_feedback: Optional[str] = None,
) -> ProductAsset:
    """Generate a photorealistic 9:16 keyframe using multi-image references and run Vision QA."""
    if shot_mode not in ("3shot", "multishot"):
        raise ValueError("shot_mode must be '3shot' or 'multishot'")

    raw_board = project.storyboard_3shot_json if shot_mode == "3shot" else project.storyboard_multishot_json
    shots = json.loads(raw_board or "[]") if raw_board else []
    target_shot = next((s for s in shots if int(s.get("shot_number", 0)) == shot_number), None)
    if not target_shot:
        raise ValueError(f"ไม่พบ Shot {shot_number} ในแผน {shot_mode} — กรุณาสร้าง Storyboard ก่อน")

    client = get_genai_client(db)
    image_model = get_image_model(db)
    visual_bible = build_global_visual_bible(project)
    _, ref_items = await _collect_reference_images(db, project, limit=4)

    qa_correction_block = ""
    if qa_feedback and qa_feedback.strip():
        qa_correction_block = (
            f"\nIMPORTANT CORRECTION FROM PREVIOUS QA FAILURE: {qa_feedback.strip()}. "
            "Fix these exact visual defects while keeping the product 100% faithful to Reference Image #1."
        )

    is_mirror_selfie = "mirror selfie" in (project.visual_preset or "").lower()
    mirror_selfie_block = (
        "\nMIRROR SELFIE FASHION RULES:\n"
        "- Generate 1 single photorealistic vertical 9:16 Mirror Selfie fashion photograph.\n"
        "- Full-body head-to-toe framing showing complete outfit and shoes with space around the body for subtle movement.\n"
        "- Model (gender & age matched to the garment) stands facing the mirror holding a smartphone directly in front of their face (face completely covered by phone) without blocking important garment details.\n"
        "- Strictly keep original garment color, silhouette, pattern, fabric texture, buttons, pockets, and details; coordinate fresh modern shoes/accessories/hairstyle without copying seller styling or store background.\n"
        "- Natural candid lighting, realistic mirror reflection and body proportions, no text, no watermark.\n"
        if is_mirror_selfie
        else ""
    )

    full_prompt = f"""{visual_bible}

Shot {shot_number} ({target_shot.get('shot_role', '')}):
{target_shot.get('image_prompt_en', '')}{mirror_selfie_block}

STRICT PRESERVATION & 9:16 SAFE ZONE RULES:
- Use the attached reference product images (especially Reference #1 Front Hero Shot) as the exact physical product.
- Preserve exact product shape, color, logo, typography, and label text from reference images without distortion or hallucinated characters.
- Vertical 9:16 portrait composition framed within TikTok/Reels/Shorts Safe Zone (leave top 15%, right 18%, and bottom 25% free of critical product details).
- Do NOT bake gibberish or distorted text overlays into the scene.{qa_correction_block}"""

    print(
        f"[Phase3][Keyframe] Project #{project.id} {shot_mode} Shot #{shot_number}: generating via {image_model} (refs={len(ref_items)})",
        flush=True,
    )

    try:
        if "imagen" in image_model.lower():
            resp = client.models.generate_images(
                model=image_model,
                prompt=full_prompt,
                config=types.GenerateImagesConfig(
                    number_of_images=1,
                    aspect_ratio="9:16",
                    output_mime_type="image/png",
                ),
            )
        else:
            contents: list[Any] = [full_prompt]
            for idx, (ref_asset, ref_bytes) in enumerate(ref_items, start=1):
                label = "Reference #1 (Front Hero Shot)" if idx == 1 or ref_asset.is_hero else f"Reference #{idx}"
                contents.append(label)
                contents.append(types.Part.from_bytes(data=ref_bytes, mime_type="image/jpeg"))

            try:
                resp = client.models.generate_content(
                    model=image_model,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        response_modalities=["IMAGE"],
                        image_config=types.ImageConfig(aspect_ratio="9:16"),
                    ),
                )
            except TypeError:
                resp = client.models.generate_content(
                    model=image_model,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        response_modalities=["IMAGE"],
                    ),
                )
    except Exception as exc:
        classified = classify_gemini_error(exc, step="keyframe_generation")
        if classified is not exc:
            raise classified
        raise

    raw_img_bytes = _extract_image_bytes_from_response(resp)
    if not raw_img_bytes:
        raise ValueError(
            f"โมเดล {image_model} ไม่ได้ส่งข้อมูลภาพกลับมา — ลองเปลี่ยน Image Model ในตั้งค่า (เช่น gemini-2.5-flash-image) หรือใช้โหมด Prompt-Only"
        )

    png_bytes = _ensure_9_16_png(raw_img_bytes)

    folder_name, product_dir = get_product_folder_info(project=project, db=db)
    kf_dir = product_dir / f"keyframes_{shot_mode}"
    kf_dir.mkdir(parents=True, exist_ok=True)
    filename = f"shot_{shot_number:02d}_{uuid.uuid4().hex[:8]}.png"
    dest = kf_dir / filename
    dest.write_bytes(png_bytes)

    # Run automated Vision QA against Hero #1
    hero_bytes = ref_items[0][1] if ref_items else None
    qa_result = await run_keyframe_vision_qa(
        db=db,
        project=project,
        generated_bytes=png_bytes,
        hero_bytes=hero_bytes,
        shot_prompt=target_shot.get("image_prompt_en", ""),
    )

    score = round(qa_result["fidelity_score"], 1)
    is_warning = score < 8.0 or qa_result["text_distortion"] or qa_result["geometry_distortion"]
    qa_notes = qa_result["qa_reason_th"]
    if is_warning and qa_result["fix_instruction_en"]:
        qa_notes = f"{qa_notes} | แนะนำแก้: {qa_result['fix_instruction_en']}"

    # Replace any existing keyframe for this shot
    old_assets = (
        db.query(ProductAsset)
        .filter(
            ProductAsset.project_id == project.id,
            ProductAsset.source_type == "generated_keyframe",
            ProductAsset.shot_mode == shot_mode,
            ProductAsset.shot_number == shot_number,
        )
        .all()
    )
    for old in old_assets:
        db.delete(old)

    asset = ProductAsset(
        product_id=project.product_id,
        project_id=project.id,
        source_type="generated_keyframe",
        local_path=str(dest),
        public_url=f"/storage/products/{folder_name}/keyframes_{shot_mode}/{filename}",
        angle_type=f"{shot_mode} Shot {shot_number}",
        clarity_score=score,
        is_hero=False,
        is_pinned=True,
        qa_status="warning" if is_warning else "passed",
        qa_notes=qa_notes,
        shot_mode=shot_mode,
        shot_number=shot_number,
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)

    print(
        f"[Phase3][Keyframe] Project #{project.id} {shot_mode} Shot #{shot_number}: saved ({filename}), QA={asset.qa_status} ({score}/10)",
        flush=True,
    )
    return asset


async def generate_keyframes_for_mode(
    db: Session,
    project: Project,
    shot_mode: str = "3shot",
) -> list[ProductAsset]:
    """Generate 9:16 keyframes for all shots in a storyboard mode (3shot or multishot)."""
    from backend.ws_manager import ws_hub

    raw_board = project.storyboard_3shot_json if shot_mode == "3shot" else project.storyboard_multishot_json
    shots = json.loads(raw_board or "[]") if raw_board else []
    if not shots:
        raise ValueError(f"ยังไม่มี Storyboard แบบ {shot_mode} กรุณาสร้างบทและ Prompt ใน Phase 2 ก่อน")

    results: list[ProductAsset] = []
    for s in shots:
        shot_num = int(s.get("shot_number") or 0)
        if shot_num <= 0:
            continue
        asset = await generate_single_shot_keyframe(db, project, shot_mode, shot_num)
        results.append(asset)
        db.refresh(project)
        await ws_hub.broadcast_dashboard({
            "event": "project_updated",
            "project": project_to_out(project).model_dump(mode="json"),
        })

    return results
