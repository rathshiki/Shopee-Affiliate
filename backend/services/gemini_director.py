import json
from typing import Any, Optional

from google.genai import types
from sqlalchemy.orm import Session

from backend.models import Product, ProductAsset, Project
from backend.services.gemini_client import (
    InsufficientCreditsOrQuotaError,
    classify_gemini_error,
    generate_content_with_retry,
    get_genai_client,
    get_text_model,
    parse_json_response,
)


from backend.services.scene_recommender import suggest_scene_background


def _build_visual_and_scene_direction(project: Project) -> str:
    """Build cohesive visual style + scene background instructions for prompts."""
    preset = (project.visual_preset or "Full Review Showcase").strip()
    scene_bg = (project.scene_background or "").strip()
    is_live_seller = "live seller" in preset.lower()
    is_mirror_selfie = "mirror selfie" in preset.lower()

    lines = [f"Selected Visual Preset: {preset}"]
    if scene_bg:
        lines.append(f"Selected Scene Background / Setting: {scene_bg}")

    if is_live_seller:
        bg_desc = scene_bg or "neat real-world Thai home / studio desk matching the product category"
        lines.append(
            "Live Seller Desk Showcase Template Rules (Keep standard Shot role order UNCHANGED):\n"
            "- Visual Framing (9:16 Vertical): Authentic Thai live-seller showcase camera setup — product(s) neatly arranged/standing in sharp focus on a clean foreground display table/counter with natural room depth behind.\n"
            f"- Scene Background: Render every shot consistently in '{bg_desc}' with natural warm daylight or clean indoor live-stream lighting and realistic depth-of-field.\n"
            "- Hand & Presenter Interaction: Natural Thai presenter hand/forearm enters gently from lower/side frame to pick up, hold, rotate, or index-finger-point at key product features/labels while keeping the product upright and unobscured inside the center Safe Zone.\n"
            "- Shot Sequence Continuity: Follow the exact requested shot roles (e.g., 3-Shot: Hook -> Showcase/Demo -> Hero CTA; Multi-Shot: Hook -> Problem -> Detail/Spec -> Usage Demo -> Benefit -> Hero CTA) within this live-seller desk setting."
        )
    elif is_mirror_selfie:
        bg_desc = scene_bg or "realistic natural-light full-length mirror setting matching the clothing style (e.g., minimalist bedroom, cozy condo hallway, or natural-light boutique)"
        lines.append(
            "Mirror Selfie Fashion Template Rules (For Apparel / Clothing Products — Keep standard Shot role order UNCHANGED):\n"
            "- Image Prompt (`image_prompt_en`) MUST specify a photorealistic, candid 9:16 vertical full-body Mirror Selfie fashion photograph referencing the attached clothing product image(s).\n"
            "- Garment Fidelity: Strictly preserve the exact original color, silhouette/cut, print/pattern, fabric texture, buttons, pockets, collar, seams, and logo details of the featured clothing item.\n"
            "- Fresh Modern Styling: Design fresh, contemporary complementary outfit pieces (matching bottoms/tops, shoes, bag, jewelry/accessories, and hairstyle) suited to the garment — NEVER copy the original store's outfit pairing or store background.\n"
            "- Model & Phone-Covering-Face Rule: Use a realistic Thai/Asian model (match gender and age naturally to the garment category) standing in front of a full-length mirror, holding a modern smartphone right in front of their face so the phone COMPLETELY covers the face without obscuring any key detail of the clothing.\n"
            f"- Full-Body Framing & Setting: Full-body head-to-toe composition with shoes completely visible and natural breathing room around the body for posing/movement. Realistic mirror reflection, accurate human proportions, candid natural daylight in '{bg_desc}', not overly staged, single 9:16 portrait photo, no text, no watermark.\n"
            "- Video Motion Prompt (`video_motion_prompt_en`) MUST describe natural mirror-selfie posing movement: the model stands in front of the mirror shifting weight smoothly, posing subtly, turning gently to a 3/4 side angle or slight back-angle glance to show the garment's fit, drape, and silhouette — while ALWAYS keeping the smartphone held up covering their face throughout the entire clip. Maintain steady, natural camera motion with moderate pace so fabric patterns, buttons, pockets, and proportions stay crisp and undistorted."
        )
    elif scene_bg:
        lines.append(f"Scene Environment Continuity: Set scenes coherently in '{scene_bg}' while preserving the chosen visual preset.")

    return "\n".join(lines)


def _build_product_context(project: Project) -> str:
    product: Optional[Product] = project.product
    title = product.title if product else project.name
    price = (product.price_text or (f"฿{product.price}" if product and product.price else "ไม่ระบุ")) if product else "ไม่ระบุ"
    desc = (product.description or "")[:1500] if product else ""
    research = project.research_summary_json or "{}"

    hero_asset = (
        next((a for a in (project.assets or []) if a.is_hero), None)
        or next((a for a in (product.assets if product else []) if a.is_hero), None)
    )
    hero_note = (
        f"Hero Reference Shot: {hero_asset.angle_type or 'Front Hero Shot'} ({hero_asset.qa_notes or 'Clean product front view'})"
        if hero_asset
        else "Use main product appearance from reference photos."
    )

    return f"""Product Title: {title}
Price: {price}
Shopee Description: {desc}
Research Summary JSON: {research}
{hero_note}"""


_SAFE_ZONE_AND_FIDELITY_RULES = """
STRICT RULES FOR EVERY SHOT:
1. `image_prompt_en` MUST describe a photorealistic 9:16 vertical commercial/UGC keyframe.
   - Frame the product cleanly within the TikTok/Reels/Shorts 9:16 Safe Zone (subject centered or slightly upper-middle, leaving the bottom 22% clear for subtitles and the right 15% edge clear for platform UI icons).
   - MUST include preservation guidance: "Preserve exact product shape, color, logo, typography, and label text from reference images without distortion or hallucinated characters."
   - Describe realistic lighting, depth of field, camera lens look (e.g., iPhone 16 Pro / Sony FX3 35mm vertical), and clean background matching the Visual Preset.
2. `video_motion_prompt_en` MUST be ready to paste directly into Veo / Gemini / Kling / Runway:
   - Specify smooth, controlled camera movement (e.g., slow stabilized push-in, gentle 15-degree arc, subtle rack focus) and natural hand/subject motion.
   - Explicitly keep motion steady and moderate in speed so product labels, logos, and typography do NOT warp, blur, or morph during video generation.
   - Include lighting mood and shot pacing.
3. `on_screen_text_th`: Short, punchy Thai on-screen hook/callout text (2–6 words) positioned mentally in safe zone.
"""


async def run_director_engine(db: Session, project: Project) -> dict[str, Any]:
    """Analyze voiceover suitability and generate both 3-Shot and Multi-Shot structured storyboards."""
    client = get_genai_client(db)
    model = get_text_model(db)

    context = _build_product_context(project)
    audio_mode = project.audio_mode or "auto"
    visual_preset = project.visual_preset or "Full Review Showcase"
    if ("live seller" in visual_preset.lower() or "mirror selfie" in visual_preset.lower()) and not (project.scene_background or "").strip():
        await suggest_scene_background(db, project, force=False)
    visual_scene_direction = _build_visual_and_scene_direction(project)

    audio_instruction = {
        "auto": (
            "Decide objectively whether this product converts better 'with_voiceover' or 'no_voiceover' (Visual/ASMR). "
            "If you recommend 'no_voiceover', leave `thai_script_line` as an empty string \"\" in all shots and rely on `on_screen_text_th` + strong visuals. "
            "If you recommend 'with_voiceover', write natural, conversational Thai voiceover lines."
        ),
        "with_voiceover": (
            "User forced `with_voiceover`. You MUST still provide an objective `voiceover_recommendation` & `voiceover_reason`, "
            "but ALL shots in both storyboards MUST include natural, engaging Thai `thai_script_line` narration."
        ),
        "no_voiceover": (
            "User forced `no_voiceover` (Visual/ASMR only). You MUST still provide an objective `voiceover_recommendation` & `voiceover_reason`, "
            "but ALL shots in both storyboards MUST have `thai_script_line` as empty string \"\" and emphasize ASMR/POV/visual storytelling + `on_screen_text_th`."
        ),
    }.get(audio_mode, "Generate natural Thai voiceover.")

    prompt = f"""You are a top Thai short-form Affiliate Video Director (TikTok Shop / Instagram Reels / YouTube Shorts).
Analyze the product below and create a complete dual-format video production plan.

{context}

{visual_scene_direction}
User Audio Mode Setting: {audio_mode}
Audio Direction: {audio_instruction}

{_SAFE_ZONE_AND_FIDELITY_RULES}

Output strictly valid JSON matching this exact schema:
{{
  "voiceover_recommendation": "with_voiceover" | "no_voiceover",
  "voiceover_reason": "เหตุผลภาษาไทยสั้นๆ 1-2 ประโยค ว่าทำไมสินค้านี้จึงเหมาะกับมีเสียงพากย์ หรือแบบไม่มีเสียงพากย์ (Visual/ASMR)",
  "caption_th": "แคปชันโพสต์ขายของภาษาไทยสั้นๆ น่ากดตะกร้า",
  "hashtags": ["#ShopeeAffiliate", "#รีวิวของดีบอกต่อ", "..."],
  "storyboard_3shot": [
    {{
      "shot_number": 1,
      "shot_role": "Hook",
      "duration_sec": 3.5,
      "thai_script_line": "...",
      "on_screen_text_th": "...",
      "image_prompt_en": "...",
      "video_motion_prompt_en": "..."
    }},
    {{
      "shot_number": 2,
      "shot_role": "Showcase / Demo",
      "duration_sec": 5.0,
      "thai_script_line": "...",
      "on_screen_text_th": "...",
      "image_prompt_en": "...",
      "video_motion_prompt_en": "..."
    }},
    {{
      "shot_number": 3,
      "shot_role": "Hero CTA",
      "duration_sec": 3.5,
      "thai_script_line": "...",
      "on_screen_text_th": "...",
      "image_prompt_en": "...",
      "video_motion_prompt_en": "..."
    }}
  ],
  "storyboard_multishot": [
    {{
      "shot_number": 1,
      "shot_role": "Hook | Problem | Detail/Spec | Usage Demo | Benefit | Hero CTA (5 to 8 shots total)",
      "duration_sec": 3.0,
      "thai_script_line": "...",
      "on_screen_text_th": "...",
      "image_prompt_en": "...",
      "video_motion_prompt_en": "..."
    }}
  ]
}}

Ensure `storyboard_3shot` has EXACTLY 3 shots (10-15s total), and `storyboard_multishot` has 5 to 8 shots covering Hook -> Problem -> Detail/Spec -> Usage Demo -> Benefit -> Hero CTA."""

    try:
        print(f"[Phase2][Director] Project #{project.id}: generating voiceover + 3-Shot & Multi-Shot (model={model})", flush=True)
        resp = await generate_content_with_retry(
            client=client,
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.4,
            ),
            step="director_script",
        )
        data = parse_json_response(resp.text)
        print(f"[Phase2][Director] Project #{project.id}: Director storyboards completed", flush=True)
    except Exception as exc:
        classified = classify_gemini_error(exc, step="director_script")
        if classified is not exc:
            raise classified
        raise

    vo_rec = data.get("voiceover_recommendation")
    if vo_rec not in ("with_voiceover", "no_voiceover"):
        vo_rec = "with_voiceover"

    project.voiceover_recommendation = vo_rec
    project.voiceover_reason = str(data.get("voiceover_reason") or "").strip()

    # Enforce audio_mode strictness on script lines
    effective_vo = (
        True
        if audio_mode == "with_voiceover"
        else False
        if audio_mode == "no_voiceover"
        else (vo_rec == "with_voiceover")
    )

    shots_3 = _normalize_shots(data.get("storyboard_3shot") or [], effective_vo)
    shots_multi = _normalize_shots(data.get("storyboard_multishot") or [], effective_vo)

    project.storyboard_3shot_json = json.dumps(shots_3, ensure_ascii=False)
    project.storyboard_multishot_json = json.dumps(shots_multi, ensure_ascii=False)

    # Save caption & hashtags into research_summary_json metadata if available
    try:
        research = json.loads(project.research_summary_json or "{}")
    except Exception:
        research = {}
    if isinstance(research, dict):
        if data.get("caption_th"):
            research["caption_th"] = data["caption_th"]
        if data.get("hashtags"):
            research["hashtags"] = data["hashtags"]
        project.research_summary_json = json.dumps(research, ensure_ascii=False)

    project.status = "ready_for_script"
    project.error_message = None
    db.commit()
    db.refresh(project)

    return {
        "voiceover_recommendation": project.voiceover_recommendation,
        "voiceover_reason": project.voiceover_reason,
        "storyboard_3shot": shots_3,
        "storyboard_multishot": shots_multi,
    }


async def generate_storyboards_from_custom_script(
    db: Session,
    project: Project,
    custom_script: str,
) -> dict[str, Any]:
    """Parse user's custom Thai script into timed 3-Shot and Multi-Shot storyboards with image & video prompts."""
    if not custom_script or not custom_script.strip():
        raise ValueError("กรุณาพิมพ์หรือวางบทพูดภาษาไทยก่อนสั่งสร้าง Prompt")

    client = get_genai_client(db)
    model = get_text_model(db)

    project.custom_script = custom_script.strip()
    context = _build_product_context(project)
    visual_preset = project.visual_preset or "Full Review Showcase"
    if ("live seller" in visual_preset.lower() or "mirror selfie" in visual_preset.lower()) and not (project.scene_background or "").strip():
        await suggest_scene_background(db, project, force=False)
    visual_scene_direction = _build_visual_and_scene_direction(project)

    prompt = f"""You are a Thai Affiliate Video Director.
The user wrote their own Thai script below. Do NOT rewrite or invent an unrelated script — parse and split the user's exact Thai script logically into timed scenes for BOTH:
1. `storyboard_3shot` (EXACTLY 3 shots: Hook -> Showcase/Demo -> Hero CTA, condensing/grouping the user's script smoothly into 3 beats)
2. `storyboard_multishot` (5 to 8 shots covering the user's script line-by-line or beat-by-beat with Hook -> Problem/Context -> Detail -> Demo -> Benefit -> CTA)

Product Context:
{context}

{visual_scene_direction}

User's Custom Thai Script:
\"\"\"
{custom_script.strip()}
\"\"\"

{_SAFE_ZONE_AND_FIDELITY_RULES}

Output strictly valid JSON:
{{
  "storyboard_3shot": [
    {{
      "shot_number": 1,
      "shot_role": "Hook",
      "duration_sec": 4.0,
      "thai_script_line": "exact Thai lines from user script for this beat",
      "on_screen_text_th": "ข้อความสั้นๆ บนจอ",
      "image_prompt_en": "...",
      "video_motion_prompt_en": "..."
    }}
  ],
  "storyboard_multishot": [
    {{
      "shot_number": 1,
      "shot_role": "Hook",
      "duration_sec": 3.0,
      "thai_script_line": "exact Thai lines from user script for this shot",
      "on_screen_text_th": "ข้อความสั้นๆ บนจอ",
      "image_prompt_en": "...",
      "video_motion_prompt_en": "..."
    }}
  ]
}}"""

    try:
        print(f"[Phase2][CustomScript] Project #{project.id}: parsing custom script into 3-Shot & Multi-Shot (model={model})", flush=True)
        resp = await generate_content_with_retry(
            client=client,
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.3,
            ),
            step="custom_script",
        )
        data = parse_json_response(resp.text)
        print(f"[Phase2][CustomScript] Project #{project.id}: Custom script storyboards completed", flush=True)
    except Exception as exc:
        classified = classify_gemini_error(exc, step="custom_script")
        if classified is not exc:
            raise classified
        raise
    shots_3 = _normalize_shots(data.get("storyboard_3shot") or [], allow_voiceover=True)
    shots_multi = _normalize_shots(data.get("storyboard_multishot") or [], allow_voiceover=True)

    project.storyboard_3shot_json = json.dumps(shots_3, ensure_ascii=False)
    project.storyboard_multishot_json = json.dumps(shots_multi, ensure_ascii=False)
    project.status = "ready_for_script"
    project.error_message = None
    db.commit()
    db.refresh(project)

    return {
        "storyboard_3shot": shots_3,
        "storyboard_multishot": shots_multi,
    }


async def draft_custom_script_with_gemini(
    db: Session,
    project: Project,
    style: str = "รีวิวป้ายยาแบบเพื่อนเล่า (เป็นกันเอง)",
    length_hint: str = "short_15s",
    notes: Optional[str] = None,
) -> str:
    """Draft a clean, natural Thai voiceover script for the user to edit in Custom Script Mode."""
    client = get_genai_client(db)
    model = get_text_model(db)
    context = _build_product_context(project)
    visual_preset = project.visual_preset or "Full Review Showcase"
    if ("live seller" in visual_preset.lower() or "mirror selfie" in visual_preset.lower()) and not (project.scene_background or "").strip():
        await suggest_scene_background(db, project, force=False)
    visual_scene_direction = _build_visual_and_scene_direction(project)

    length_desc = {
        "short_15s": "ความยาวสั้น ~12-18 วินาที (ประมาณ 3-5 ประโยคสั้นๆ กระชับ เหมาะกับคลิป 3-Shot)",
        "medium_25s": "ความยาวกลาง ~22-30 วินาที (ประมาณ 5-7 ประโยค เล่าจุดเด่นครบ เหมาะกับคลิป 5-6 ช็อต)",
        "detailed_40s": "ความยาวละเอียด ~35-45 วินาที (ประมาณ 7-10 ประโยค ครบทั้ง Hook ปัญหา สเปก วิธีใช้ และปิดการขาย)",
    }.get(length_hint, "ความยาวสั้น ~15-25 วินาที (ประมาณ 4-6 ประโยค)")

    extra_notes = (notes or "").strip() or "ไม่มีคำสั่งเพิ่มเติม — เน้นจุดขายจริงของสินค้าให้น่ากดตะกร้า"

    prompt = f"""คุณคือนักเขียนบทคลิปสั้นป้ายยา Shopee Affiliate มืออาชีพในไทย
จงเขียนบทพูดพากย์เสียงภาษาไทยสำหรับสินค้าด้านล่าง เพื่อนำไปวางในช่อง Custom Script ให้ผู้ใช้แก้ไขหรือเอาไปพากย์ต่อได้ทันที

ข้อมูลสินค้า:
{context}

{visual_scene_direction}
สไตล์การพูดที่ผู้ใช้เลือก: {style}
ความยาวที่ต้องการ: {length_desc}
จุดเน้นเพิ่มเติมจากผู้ใช้: {extra_notes}

กติกาการเขียนบท (สำคัญมาก):
1. เขียนเฉพาะ "คำพูดจริง" ที่ใช้พากย์เสียง เรียงบรรทัดละ 1 ประโยคสั้นๆ ชัดๆ อ่านเป็นธรรมชาติเหมือนคนไทยพูดจริง (เช่น "ใครเจอปัญหา...", "ตัวนี้บอกเลยว่า...", "พิกัดอยู่ในตะกร้าซ้ายล่างเลย")
2. ห้ามใส่ป้ายกำกับฉากหรือคำอธิบายในวงเล็บ เช่น ห้ามเขียน [Shot 1], [Hook], (ยิ้ม), (เสียงเพลง), เครื่องหมาย * หรือ - นำหน้าบรรทัด
3. ระวังการเว้นวรรคภาษาไทย: ห้ามเว้นวรรคซ้ำซ้อนหรือเว้นวรรคกลางคำ ให้เว้นวรรคเฉพาะจุดแบ่งจังหวะหายใจสั้นๆ เพื่อให้ TTS อ่านลื่นไม่สะดุด
4. ปิดท้ายด้วย Call-to-Action ชวนกดตะกร้าซ้ายล่างอย่างเป็นธรรมชาติ

ตอบเป็น JSON เท่านั้น:
{{
  "custom_script": "ประโยคที่ 1\\nประโยคที่ 2\\nประโยคที่ 3..."
}}"""

    try:
        print(
            f"[Phase2][DraftScript] Project #{project.id}: drafting Thai custom script (model={model}, style={style})",
            flush=True,
        )
        resp = await generate_content_with_retry(
            client=client,
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.6,
            ),
            step="draft_custom_script",
        )
        data = parse_json_response(resp.text)
        print(f"[Phase2][DraftScript] Project #{project.id}: script draft completed", flush=True)
    except Exception as exc:
        classified = classify_gemini_error(exc, step="draft_custom_script")
        if classified is not exc:
            raise classified
        raise

    raw_script = str(data.get("custom_script") or "").strip()
    if not raw_script:
        raise ValueError("Gemini ไม่ได้ส่งข้อความบทพากย์กลับมา กรุณาลองกดใหม่อีกครั้ง")

    # Normalize lines cleanly
    cleaned_lines = [line.strip().lstrip("-• ").strip() for line in raw_script.splitlines() if line.strip()]
    final_script = "\n".join(cleaned_lines)

    project.custom_script = final_script
    if project.status not in ("rendering",):
        project.status = "ready_for_script"
    project.error_message = None
    db.commit()
    db.refresh(project)
    return final_script


def _normalize_shots(shots: list[Any], allow_voiceover: bool) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    for idx, s in enumerate(shots, start=1):
        if not isinstance(s, dict):
            continue
        normalized.append({
            "shot_number": int(s.get("shot_number") or idx),
            "shot_role": str(s.get("shot_role") or f"Shot {idx}"),
            "duration_sec": float(s.get("duration_sec") or 3.5),
            "thai_script_line": str(s.get("thai_script_line") or "").strip() if allow_voiceover else "",
            "on_screen_text_th": str(s.get("on_screen_text_th") or "").strip(),
            "image_prompt_en": str(s.get("image_prompt_en") or "").strip(),
            "video_motion_prompt_en": str(s.get("video_motion_prompt_en") or "").strip(),
        })
    return normalized
