import json
from typing import Any, Optional

from google.genai import types
from sqlalchemy.orm import Session

from backend.models import Project
from backend.services.gemini_client import (
    generate_content_with_retry,
    get_gemini_api_key,
    get_genai_client,
    get_text_model,
    parse_json_response,
)

SCENE_BACKGROUND_PRESETS: list[str] = [
    "บรรยากาศห้องนั่งเล่นในบ้าน โต๊ะไม้โทนอบอุ่น",
    "โกดังสินค้า / คลังพัสดุมีกล่องวางซ้อนด้านหลัง",
    "โต๊ะในห้องครัว / เคาน์เตอร์ครัวสว่างสะอาดตา",
    "สวนหลังบ้าน / ระเบียงบ้านแสงธรรมชาติ",
    "เคาน์เตอร์อ่างล้างหน้าในห้องน้ำ / มุมซักล้าง",
    "ร้านอะไหล่ / มุมอู่ซ่อมรถมีชั้นวางของ",
    "โต๊ะรีวิวสกินแคร์/น้ำหอม สตูดิโอไลฟ์ขายของ",
    "โต๊ะทำงาน / มุมแอดมินสายเทคและแกดเจ็ต",
]


def heuristic_scene_for_product(title: str, description: str = "") -> tuple[str, str]:
    """Choose a matching realistic background from product keywords when AI is unavailable."""
    text = f"{title} {description}".lower()
    rules: list[tuple[tuple[str, ...], str, str]] = [
        (
            ("ยาง", "มอเตอร์ไซค์", "รถยนต์", "อะไหล่", "น้ำมันเครื่อง", "ไขควง", "ประแจ", "tire", "motor", "car"),
            "ร้านอะไหล่ / มุมอู่ซ่อมรถมีชั้นวางของ",
            "เป็นสินค้าเกี่ยวกับยานยนต์/ช่าง จึงเหมาะกับฉากร้านอะไหล่หรือโกดังสินค้า",
        ),
        (
            ("ซักผ้า", "ผงซักฟอก", "ปรับผ้านุ่ม", "ตะกร้าผ้า", "ห้องน้ำ", "แชมพู", "สบู่", "ยาสีฟัน", "แปรงสีฟัน", "ส้วม", "ก๊อกน้ำ"),
            "เคาน์เตอร์อ่างล้างหน้าในห้องน้ำ / มุมซักล้าง",
            "เป็นสินค้าใช้ในห้องน้ำและซักล้าง จึงเหมาะกับบรรยากาศห้องน้ำ/มุมซักล้างในบ้าน",
        ),
        (
            ("ครัว", "กระทะ", "หม้อ", "จาน", "ชาม", "มีด", "เขียง", "แก้ว", "กาแฟ", "ชา", "อาหาร", "ขนม", "kitchen", "tumbler", "ขวดน้ำ"),
            "โต๊ะในห้องครัว / เคาน์เตอร์ครัวสว่างสะอาดตา",
            "เป็นสินค้าอุปโภคบริโภคหรือของใช้ในครัว จึงเหมาะกับโต๊ะ/เคาน์เตอร์ห้องครัว",
        ),
        (
            ("ต้นไม้", "ปุ๋ย", "สายยาง", "สวน", "กลางแจ้ง", "แคมป์", "เต็นท์", "เก้าอี้สนาม", "garden", "outdoor", "camping"),
            "สวนหลังบ้าน / ระเบียงบ้านแสงธรรมชาติ",
            "เป็นสินค้าใช้งานนอกบ้านหรือทำสวน จึงเหมาะกับฉากสวนในบ้านแสงธรรมชาติ",
        ),
        (
            ("น้ำหอม", "ครีม", "เซรั่ม", "กันแดด", "ลิป", "มาส์ก", "โลชั่น", "เครื่องสำอาง", "perfume", "serum", "skincare"),
            "โต๊ะรีวิวสกินแคร์/น้ำหอม สตูดิโอไลฟ์ขายของ",
            "เป็นสินค้าความงาม/น้ำหอม จึงเหมาะกับโต๊ะรีวิวจัดไฟสวยๆ สไตล์ไลฟ์ขายของ",
        ),
        (
            ("ปลั๊ก", "พาวเวอร์แบงก์", "ลำโพง", "สายชาร์จ", "หูฟัง", "คีย์บอร์ด", "เมาส์", "ขาตั้ง", "router", "usb"),
            "โกดังสินค้า / คลังพัสดุมีกล่องวางซ้อนด้านหลัง",
            "เป็นสินค้าแก็ดเจ็ต/อุปกรณ์ไฟฟ้ายอดฮิต เหมาะกับโต๊ะวางโชว์หน้าโกดังแพ็กของสไตล์ร้านไลฟ์ขายของ",
        ),
    ]
    for keywords, scene, reason in rules:
        if any(kw in text for kw in keywords):
            return scene, reason
    return (
        "บรรยากาศห้องนั่งเล่นในบ้าน โต๊ะไม้โทนอบอุ่น",
        "เป็นของใช้ทั่วไปที่เหมาะกับโต๊ะไม้ในบ้านบรรยากาศเป็นกันเองสไตล์ไลฟ์ขายของ",
    )


async def suggest_scene_background(
    db: Session,
    project: Project,
    force: bool = False,
) -> dict[str, Any]:
    """Recommend a realistic Thai live-selling scene background tailored to this product."""
    product = project.product
    title = product.title if product else project.name
    description = (product.description or "")[:1000] if product else ""

    if not force and project.scene_background and project.scene_background.strip():
        return {
            "scene_background": project.scene_background.strip(),
            "reason": "ใช้ฉากหลังที่ตั้งค่าไว้ในโปรเจกต์",
            "source": "existing",
            "presets": SCENE_BACKGROUND_PRESETS,
        }

    # Check if research_summary already recommended a scene background
    if not force and project.research_summary_json:
        try:
            research = json.loads(project.research_summary_json)
            rec = str(research.get("recommended_scene_background") or "").strip()
            rec_reason = str(research.get("recommended_scene_background_reason") or "").strip()
            if rec:
                project.scene_background = rec
                db.commit()
                db.refresh(project)
                return {
                    "scene_background": rec,
                    "reason": rec_reason or "แนะนำอัตโนมัติจากผลวิจัยสินค้า",
                    "source": "research",
                    "presets": SCENE_BACKGROUND_PRESETS,
                }
        except Exception:
            pass

    fallback_scene, fallback_reason = heuristic_scene_for_product(title, description)
    api_key = get_gemini_api_key(db)
    if not api_key or api_key == "your_gemini_api_key_here":
        project.scene_background = fallback_scene
        db.commit()
        db.refresh(project)
        return {
            "scene_background": fallback_scene,
            "reason": fallback_reason,
            "source": "fallback",
            "presets": SCENE_BACKGROUND_PRESETS,
        }

    prompt = f"""คุณคือ Art Director สำหรับคลิป Affiliate สไตล์ไลฟ์ขายของในไทย (วางสินค้าบนโต๊ะด้านหน้า หยิบจับ/ชี้จุดเด่น)
จงเลือก "สถานที่/ฉากหลัง (Scene Background)" ภาษาไทย 1 แห่งที่สมจริงและเข้ากับสินค้านี้ที่สุด

ตัวอย่างฉากหลัง:
- บรรยากาศห้องนั่งเล่นในบ้าน โต๊ะไม้โทนอบอุ่น
- โกดังสินค้า / คลังพัสดุมีกล่องวางซ้อนด้านหลัง
- โต๊ะในห้องครัว / เคาน์เตอร์ครัวสว่างสะอาดตา
- สวนหลังบ้าน / ระเบียงบ้านแสงธรรมชาติ
- เคาน์เตอร์อ่างล้างหน้าในห้องน้ำ / มุมซักล้าง
- ร้านอะไหล่ / มุมอู่ซ่อมรถมีชั้นวางของ
- โต๊ะรีวิวสกินแคร์/น้ำหอม สตูดิโอไลฟ์ขายของ
- หรือสถานที่เฉพาะอื่นๆ ที่เข้ากับตัวสินค้านี้โดยตรง

ชื่อสินค้า: {title}
รายละเอียดสินค้า: {description or "-"}

ตอบกลับเป็น JSON เท่านั้น:
{{
  "scene_background": "ชื่อสถานที่ฉากหลังภาษาไทยกระชับ ชัดเจน เห็นภาพพื้นหลัง",
  "reason": "เหตุผลสั้นๆ 1 ประโยคว่าทำไมฉากหลังนี้เหมาะกับสินค้า"
}}"""

    scene = fallback_scene
    reason = fallback_reason
    source = "fallback"

    try:
        client = get_genai_client(db)
        model = get_text_model(db)
        resp = await generate_content_with_retry(
            client=client,
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.3,
            ),
            step="scene_background",
        )
        data = parse_json_response(resp.text)
        ai_scene = str(data.get("scene_background") or "").strip()
        if ai_scene:
            scene = ai_scene
            reason = str(data.get("reason") or "AI เลือกฉากหลังที่เหมาะสมกับประเภทสินค้าให้แล้ว").strip()
            source = "ai"
    except Exception as exc:
        print(f"[SceneRecommender] Falling back to heuristic ({exc})", flush=True)

    project.scene_background = scene
    db.commit()
    db.refresh(project)
    return {
        "scene_background": scene,
        "reason": reason,
        "source": source,
        "presets": SCENE_BACKGROUND_PRESETS,
    }
