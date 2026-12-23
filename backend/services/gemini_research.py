import io
import json
from pathlib import Path
from typing import Any, Optional

import httpx
from google.genai import types
from PIL import Image
from sqlalchemy.orm import Session

from backend.config import resolve_asset_path
from backend.models import Product, ProductAsset, Project
from backend.services.gemini_client import (
    InsufficientCreditsOrQuotaError,
    classify_gemini_error,
    generate_content_with_retry,
    get_execution_mode,
    get_genai_client,
    get_text_model,
    parse_json_response,
)


def _extract_grounding_sources(response: Any) -> list[dict[str, str]]:
    sources: list[dict[str, str]] = []
    seen = set()
    try:
        candidates = getattr(response, "candidates", None) or []
        for cand in candidates:
            meta = getattr(cand, "grounding_metadata", None)
            chunks = getattr(meta, "grounding_chunks", None) or []
            for ch in chunks:
                web = getattr(ch, "web", None)
                if web and getattr(web, "uri", None):
                    uri = web.uri
                    if uri not in seen:
                        seen.add(uri)
                        sources.append({
                            "title": getattr(web, "title", None) or uri,
                            "url": uri,
                        })
    except Exception:
        pass
    return sources


async def run_web_research(
    db: Session,
    project: Project,
    skip_grounding: bool = False,
) -> dict[str, Any]:
    """Use Gemini + Google Search Grounding (or Shopee-only fallback in Prompt-Only mode) to research product."""
    client = get_genai_client(db)
    model = get_text_model(db)
    exec_mode = get_execution_mode(db)
    product: Optional[Product] = project.product

    title = product.title if product else project.name
    price_text = (product.price_text or (f"฿{product.price}" if product and product.price else "")) if product else ""
    desc = (product.description or "")[:2500] if product else ""
    specs = (product.specs_json or "{}")[:1200] if product else "{}"

    use_grounding = not skip_grounding and exec_mode != "prompt_only"
    grounded_text = ""
    sources: list[dict[str, str]] = []
    used_fallback_note: Optional[str] = None

    if use_grounding:
        search_prompt = f"""คุณคือผู้เชี่ยวชาญด้านการวิจัยสินค้า E-commerce และ Affiliate Marketing ในประเทศไทย
กรุณาค้นหาข้อมูลเพิ่มเติมจากเว็บสำหรับสินค้านี้:
- ชื่อสินค้า: {title}
- ราคาโดยประมาณ: {price_text}
- รายละเอียดจาก Shopee: {desc}
- สเปกเบื้องต้น: {specs}

สิ่งที่ต้องการค้นหาและรวบรวมเป็นภาษาไทย:
1. สเปกสำคัญและคุณสมบัติเด่นที่ตรวจสอบได้จริง
2. ปัญหาของผู้ใช้จริง (User Pain Points) ที่สินค้านี้ช่วยแก้ได้
3. จุดขายหลัก (Key Selling Points) และข้อดี-ข้อสังเกตจากรีวิวผู้ใช้จริง
4. กลุ่มเป้าหมายและสถานการณ์การใช้งานจริง (Usage Scenarios)
5. ไอเดีย Hook เปิดคลิป 3 วินาทีแรกที่ดึงดูดคนดูบน TikTok/Reels/Shorts"""

        try:
            print(f"[Phase2][Research] Project #{project.id}: calling Google Search Grounding (model={model})", flush=True)
            grounded_resp = await generate_content_with_retry(
                client=client,
                model=model,
                contents=search_prompt,
                config=types.GenerateContentConfig(
                    tools=[types.Tool(google_search=types.GoogleSearch())],
                    temperature=0.3,
                ),
                step="search_grounding",
            )
            grounded_text = getattr(grounded_resp, "text", "") or ""
            sources = _extract_grounding_sources(grounded_resp)
            print(f"[Phase2][Research] Project #{project.id}: Search Grounding done (sources={len(sources)})", flush=True)
        except Exception as exc:
            classified = classify_gemini_error(exc, step="search_grounding")
            if isinstance(classified, InsufficientCreditsOrQuotaError):
                # In auto_fallback mode, surface INSUFFICIENT_CREDITS_OR_QUOTA so UI can offer Prompt-Only switch
                if exec_mode == "auto_fallback":
                    raise classified
                # In full_auto, try falling back gracefully to Shopee page details if only grounding is tier-restricted
                used_fallback_note = "Google Search Grounding ติดข้อจำกัดโควตา/แผนฟรี — สรุปจากข้อมูลหน้าสินค้า Shopee แทน"
            elif classified is not exc:
                raise classified
            else:
                raise
    else:
        print(f"[Phase2][Research] Project #{project.id}: Prompt-Only mode — skipping Search Grounding", flush=True)
        used_fallback_note = "Prompt-Only Mode: ข้าม Google Search Grounding และสรุปจากข้อมูลหน้า Shopee เพื่อประหยัดเครดิต"

    structure_prompt = f"""สรุปผลการวิจัยสินค้าต่อไปนี้ให้อยู่ในรูปแบบ JSON ที่กำหนดเท่านั้น (ภาษาไทยที่เป็นธรรมชาติ กระชับ ใช้งานทำคลิป Affiliate ได้ทันที):

ชื่อสินค้า: {title}
ราคา: {price_text}
รายละเอียดจากหน้าสินค้า Shopee: {desc}
สเปกจากหน้าสินค้า Shopee: {specs}
ข้อมูลเพิ่มเติมจาก Search Grounding (ถ้ามี):
{grounded_text or "ไม่มี (ให้วิเคราะห์และสรุปจากข้อมูลหน้าสินค้า Shopee ด้านบนอย่างครบถ้วน)"}

รูปแบบ JSON ที่ต้องการ:
{{
  "product_category": "หมวดหมู่สินค้าสั้นๆ",
  "verified_specs": ["สเปก 1", "สเปก 2", "..."],
  "user_pain_points": ["ปัญหาที่เจอ 1", "ปัญหาที่เจอ 2", "..."],
  "key_selling_points": ["จุดขาย 1", "จุดขาย 2", "..."],
  "real_user_review_insights": ["อินไซต์จุดเด่นที่ผู้ซื้อมักให้ความสำคัญ 1", "2"],
  "target_audience": "กลุ่มเป้าหมายหลัก",
  "usage_scenarios": ["สถานการณ์ใช้งาน 1", "สถานการณ์ใช้งาน 2"],
  "suggested_hooks_th": ["ประโยค Hook 1", "ประโยค Hook 2", "ประโยค Hook 3"],
  "recommended_scene_background": "สถานที่ฉากหลังตั้งต้นสำหรับถ่ายคลิปไลฟ์ขายของ/รีวิวที่เหมาะกับสินค้านี้ที่สุด (เช่น 'บรรยากาศห้องนั่งเล่นในบ้าน โต๊ะไม้โทนอบอุ่น', 'โกดังสินค้า / คลังพัสดุมีกล่องวางซ้อนด้านหลัง', 'โต๊ะในห้องครัว / เคาน์เตอร์ครัวสว่างสะอาดตา', 'สวนหลังบ้าน / ระเบียงบ้านแสงธรรมชาติ', 'เคาน์เตอร์อ่างล้างหน้าในห้องน้ำ / มุมซักล้าง', 'ร้านอะไหล่ / มุมอู่ซ่อมรถมีชั้นวางของ' หรือสถานที่ที่เข้ากับสินค้า)",
  "recommended_scene_background_reason": "เหตุผลสั้นๆ 1 ประโยคว่าทำไมฉากหลังนี้เหมาะกับสินค้านี้"
}}"""

    try:
        print(f"[Phase2][Research] Project #{project.id}: structuring summary JSON (model={model})", flush=True)
        json_resp = await generate_content_with_retry(
            client=client,
            model=model,
            contents=structure_prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.2,
            ),
            step="research_summary",
        )
        research_data = parse_json_response(json_resp.text)
        print(f"[Phase2][Research] Project #{project.id}: summary JSON completed", flush=True)
    except Exception as exc:
        classified = classify_gemini_error(exc, step="research_summary")
        if classified is not exc:
            raise classified
        raise

    if not isinstance(research_data, dict):
        research_data = {"raw_notes": grounded_text}
    research_data["sources"] = sources
    if used_fallback_note:
        research_data["fallback_note"] = used_fallback_note

    rec_scene = str(research_data.get("recommended_scene_background") or "").strip()
    if rec_scene and not (project.scene_background or "").strip():
        project.scene_background = rec_scene

    project.research_summary_json = json.dumps(research_data, ensure_ascii=False)
    db.commit()
    db.refresh(project)
    return research_data


async def _load_asset_jpeg_bytes(asset: ProductAsset) -> Optional[bytes]:
    raw_bytes: Optional[bytes] = None
    resolved = resolve_asset_path(asset.local_path, asset.public_url)
    if resolved and resolved.exists():
        raw_bytes = resolved.read_bytes()
    elif asset.source_url and asset.source_url.startswith("http"):
        try:
            async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
                r = await client.get(asset.source_url)
                if r.status_code == 200:
                    raw_bytes = r.content
        except Exception:
            return None

    if not raw_bytes:
        return None

    try:
        img = Image.open(io.BytesIO(raw_bytes))
        if img.mode in ("RGBA", "P", "LA"):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            if img.mode == "P":
                img = img.convert("RGBA")
            bg.paste(img, mask=img.split()[-1] if "A" in img.mode else None)
            img = bg
        elif img.mode != "RGB":
            img = img.convert("RGB")

        img.thumbnail((1024, 1024))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=85)
        return buf.getvalue()
    except Exception:
        return raw_bytes


async def run_visual_audit(
    db: Session,
    project: Project,
    allow_heuristic_fallback: bool = False,
) -> list[ProductAsset]:
    """Use Gemini Vision to classify angles, penalize cluttered Shopee promo banners, and pick Front Hero Shot."""
    client = get_genai_client(db)
    model = get_text_model(db)
    exec_mode = get_execution_mode(db)

    assets = (
        db.query(ProductAsset)
        .filter(
            (ProductAsset.project_id == project.id)
            | ((ProductAsset.product_id == project.product_id) & (ProductAsset.product_id.isnot(None))),
            ProductAsset.source_type.in_(["gallery", "upload", "search"]),
        )
        .order_by(ProductAsset.id.asc())
        .all()
    )

    if not assets:
        return []

    contents: list[Any] = [
        """คุณคือ Art Director และผู้เชี่ยวชาญด้าน Product Visual Audit
กรุณาตรวจสอบรูปสินค้าแต่ละใบด้านล่าง (ระบุด้วย asset_id) เพื่อคัดภาพอ้างอิงสำหรับสร้าง Keyframe วิดีโอ:
1. จำแนก angle_type เป็นหนึ่งใน: "Front Hero Shot", "Side/3-4 Angle", "Back/Label", "Usage", "Promo Banner / Cluttered"
2. ตรวจสอบความรก/ป้ายโฆษณาของ Shopee (has_clutter): ให้ถือว่ามี clutter (true) หากภาพมีกรอบแดง Shopee, ป้ายส่งฟรี, โค้ดลดราคา, สติกเกอร์โปรโมชั่น, ข้อความโฆษณาขนาดใหญ่ทับสินค้า, ลายน้ำรกตา หรือเป็นภาพโลโก้ธนาคาร/ช่องทางชำระเงิน/ตารางผ่อนชำระ/โลโก้ขนส่ง
3. ให้คะแนนความคมชัดและความคลีนของภาพ (clarity_score ตั้งแต่ 0.0 ถึง 10.0):
   - ภาพสินค้ามุมตรงที่คลีน พื้นหลังเรียบ ไม่มีสติกเกอร์โปรโมชั่นทับตัวสินค้า ให้คะแนนสูง (8.0–10.0)
   - ภาพที่มีกรอบแดง Shopee / ป้ายส่งฟรี / โค้ดส่วนลด / ข้อความรก ให้หักคะแนนหนักเหลือ <= 3.5 (ถ้าเป็นภาพโลโก้ธนาคารหรือป้ายชำระเงินที่ไม่ใช่ตัวสินค้าให้ <= 1.0 และ has_clutter=true)
4. เลือกภาพที่เหมาะสมเป็นภาพมุมตรงหลักอันดับ 1 (is_front_hero_candidate: true สำหรับภาพมุมตรงที่คลีนที่สุด)

ตอบกลับเป็น JSON Array เท่านั้น ตามโครงสร้างนี้:
[
  {
    "asset_id": 123,
    "angle_type": "Front Hero Shot",
    "clarity_score": 9.2,
    "has_clutter": false,
    "clutter_reason": "ภาพสินค้ามุมตรงคมชัด ไม่มีกรอบแดงหรือข้อความโปรโมชั่นบัง",
    "is_front_hero_candidate": true
  }
]"""
    ]

    valid_assets: list[ProductAsset] = []
    for asset in assets[:15]:
        img_bytes = await _load_asset_jpeg_bytes(asset)
        if not img_bytes:
            continue
        valid_assets.append(asset)
        contents.append(f"asset_id={asset.id} (source_type={asset.source_type})")
        contents.append(types.Part.from_bytes(data=img_bytes, mime_type="image/jpeg"))

    if not valid_assets:
        print(f"[Phase2][Vision] Project #{project.id}: no readable assets to audit", flush=True)
        return assets

    try:
        print(f"[Phase2][Vision] Project #{project.id}: auditing {len(valid_assets)} image(s) (model={model})", flush=True)
        resp = await generate_content_with_retry(
            client=client,
            model=model,
            contents=contents,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.1,
            ),
            step="visual_audit",
        )
        audit_list = parse_json_response(resp.text)
        print(f"[Phase2][Vision] Project #{project.id}: Vision audit completed", flush=True)
    except Exception as exc:
        classified = classify_gemini_error(exc, step="visual_audit")
        if isinstance(classified, InsufficientCreditsOrQuotaError):
            if allow_heuristic_fallback or exec_mode == "prompt_only":
                # Graceful fallback: preserve first image as Hero so Prompt-Only can proceed
                for idx, a in enumerate(assets):
                    if not a.project_id:
                        a.project_id = project.id
                    a.is_hero = idx == 0
                    a.is_pinned = True
                    a.angle_type = a.angle_type or ("Front Hero Shot" if idx == 0 else "Gallery Image")
                    a.clarity_score = a.clarity_score or 7.5
                    a.qa_status = "passed"
                    a.qa_notes = "ข้าม Vision Audit (โควตาจำกัด) — สามารถเลือก Hero และปักหมุดเองได้"
                db.commit()
                for a in assets:
                    db.refresh(a)
                return assets
            raise classified
        if classified is not exc:
            raise classified
        raise

    if not isinstance(audit_list, list):
        audit_list = []

    by_id: dict[int, dict[str, Any]] = {}
    for item in audit_list:
        if isinstance(item, dict) and item.get("asset_id") is not None:
            by_id[int(item["asset_id"])] = item

    for a in assets:
        a.is_hero = False
        if not a.project_id:
            a.project_id = project.id

    best_hero: Optional[ProductAsset] = None
    best_hero_score = -1.0

    for a in valid_assets:
        info = by_id.get(a.id)
        if not info:
            continue
        angle = str(info.get("angle_type") or "Side/3-4 Angle")
        score = float(info.get("clarity_score") or 5.0)
        has_clutter = bool(info.get("has_clutter", False))
        reason = str(info.get("clutter_reason") or "").strip()
        is_hero_cand = bool(info.get("is_front_hero_candidate", False))

        if has_clutter and score > 3.5:
            score = 3.5

        a.angle_type = angle
        a.clarity_score = round(score, 1)
        a.qa_status = "warning" if has_clutter else "passed"
        a.qa_notes = reason
        a.is_pinned = not has_clutter and score >= 5.0

        candidate_rank = score + (3.0 if (is_hero_cand or angle == "Front Hero Shot") and not has_clutter else 0.0)
        if candidate_rank > best_hero_score:
            best_hero_score = candidate_rank
            best_hero = a

    if best_hero:
        best_hero.is_hero = True
        best_hero.is_pinned = True

    db.commit()
    for a in assets:
        db.refresh(a)

    return sorted(
        assets,
        key=lambda x: (
            1 if x.is_hero else 0,
            1 if x.is_pinned else 0,
            x.clarity_score if x.clarity_score is not None else 0.0,
        ),
        reverse=True,
    )
