from pathlib import Path

from fastapi import APIRouter

from backend.config import ROOT_DIR

router = APIRouter(prefix="/api/fonts", tags=["fonts"])

FONTS_DIR = ROOT_DIR / "backend" / "assets" / "fonts"
FONTS_DIR.mkdir(parents=True, exist_ok=True)

FONT_CATALOG = [
    {
        "id": "google_sans_thai",
        "filename": "GoogleSansThai-Bold.ttf",
        "font_family": "Google Sans",
        "label": "Google Sans Thai Bold",
        "description": "มินิมอล สวยพรีเมียมสไตล์ Google รองรับภาษาไทยคมชัด",
        "featured": True,
    },
    {
        "id": "kanit",
        "filename": "Kanit-Bold.ttf",
        "font_family": "Kanit",
        "label": "Kanit Bold",
        "description": "ทันสมัย อ่านง่าย เหมาะกับรีวิวทั่วไป",
        "featured": True,
    },
    {
        "id": "prompt",
        "filename": "Prompt-Bold.ttf",
        "font_family": "Prompt",
        "label": "Prompt Bold",
        "description": "ตัวอวบคมชัด เหมาะกับสายแกดเจ็ต/สเปก",
        "featured": True,
    },
    {
        "id": "noto_sans_thai",
        "filename": "NotoSansThai-Bold.ttf",
        "font_family": "Noto Sans Thai",
        "label": "Noto Sans Thai Bold",
        "description": "สะอาดตา เป็นทางการ น่าเชื่อถือ",
        "featured": True,
    },
    {
        "id": "mitr",
        "filename": "Mitr-SemiBold.ttf",
        "font_family": "Mitr",
        "label": "Mitr SemiBold",
        "description": "หัวกลมเป็นมิตร เหมาะกับของใช้ในบ้าน/สัตว์เลี้ยง/ไลฟ์สไตล์",
        "featured": True,
    },
    {
        "id": "chakra_petch",
        "filename": "ChakraPetch-Bold.ttf",
        "font_family": "Chakra Petch",
        "label": "Chakra Petch Bold",
        "description": "แนวเทค/เกมมิ่ง/อุปกรณ์ช่าง",
        "featured": True,
    },
    {
        "id": "anuphan",
        "filename": "Anuphan-Bold.ttf",
        "font_family": "Anuphan",
        "label": "Anuphan Bold",
        "description": "โมเดิร์นสะอาดตา อ่านง่ายมาก",
        "featured": False,
    },
    {
        "id": "ibm_plex_sans_thai",
        "filename": "IBMPlexSansThai-Bold.ttf",
        "font_family": "IBM Plex Sans Thai",
        "label": "IBM Plex Sans Thai Bold",
        "description": "ชัดเจน สไตล์เทค มืออาชีพ",
        "featured": False,
    },
    {
        "id": "noto_sans_thai_looped",
        "filename": "NotoSansThaiLooped-Bold.ttf",
        "font_family": "Noto Sans Thai Looped",
        "label": "Noto Sans Thai Looped Bold",
        "description": "มีหัวอ่านชัด เหมาะกับซับไตเติ้ลและข้อความยาว",
        "featured": False,
    },
    {
        "id": "sarabun",
        "filename": "Sarabun-Bold.ttf",
        "font_family": "Sarabun",
        "label": "Sarabun Bold",
        "description": "ฟอนต์มีหัวมาตรฐาน อ่านคล่องตา",
        "featured": False,
    },
    {
        "id": "bai_jamjuree",
        "filename": "BaiJamjuree-Bold.ttf",
        "font_family": "Bai Jamjuree",
        "label": "Bai Jamjuree Bold",
        "description": "ทรงเหลี่ยมมน ทันสมัย สายไอที/ไลฟ์สไตล์",
        "featured": False,
    },
    {
        "id": "mali",
        "filename": "Mali-Bold.ttf",
        "font_family": "Mali",
        "label": "Mali Bold",
        "description": "ลายมือน่ารัก สดใส เป็นกันเอง",
        "featured": False,
    },
    {
        "id": "sriracha",
        "filename": "Sriracha-Regular.ttf",
        "font_family": "Sriracha",
        "label": "Sriracha",
        "description": "แนวป้ายร้าน/ของกิน/โปรโมชันเด่น",
        "featured": False,
    },
    {
        "id": "itim",
        "filename": "Itim-Regular.ttf",
        "font_family": "Itim",
        "label": "Itim",
        "description": "ตัวมนสไตล์การ์ตูน น่ารักอ่านสนุก",
        "featured": False,
    },
    {
        "id": "krub",
        "filename": "Krub-Bold.ttf",
        "font_family": "Krub",
        "label": "Krub Bold",
        "description": "โปร่งสบายตา เรียบหรู",
        "featured": False,
    },
    {
        "id": "athiti",
        "filename": "Athiti-Bold.ttf",
        "font_family": "Athiti",
        "label": "Athiti Bold",
        "description": "ร่วมสมัย สะอาด เหมาะกับความงาม/แฟชั่น",
        "featured": False,
    },
    {
        "id": "charmonman",
        "filename": "Charmonman-Bold.ttf",
        "font_family": "Charmonman",
        "label": "Charmonman Bold",
        "description": "อ่อนช้อยหรูหรา เหมาะกับสินค้าพรีเมียม/ของขวัญ",
        "featured": False,
    },
]


@router.get("")
def list_fonts():
    FONTS_DIR.mkdir(parents=True, exist_ok=True)
    result = []
    for item in FONT_CATALOG:
        fpath = FONTS_DIR / item["filename"]
        if fpath.exists():
            result.append({
                **item,
                "url": f"/assets/fonts/{item['filename']}",
                "size_bytes": fpath.stat().st_size,
            })
    return result
