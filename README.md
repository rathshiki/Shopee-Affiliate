# Affiliate Video Studio (Shopee Thailand)

Modular local application for researching affiliate products and generating AI short-form video production assets (9:16 Reels / TikTok / YouTube Shorts).

---

## Architecture / โครงสร้างโปรเจกต์
- `backend/` — Python FastAPI + SQLite + SQLAlchemy + WebSocket Hub (`/ws/extension`, `/ws/dashboard`) + Platform Adapter (`backend/platforms/shopee.py`).
- `extension/` — Chrome Extension (Manifest V3) working inside your real logged-in Chrome session (`affiliate.shopee.co.th`, `shopee.co.th`, `s.shopee.co.th`).
- `frontend/` — Next.js App Router + Tailwind CSS + TypeScript dark-mode Studio UI.

---

## Cross-Platform Sync (Windows ↔ MacBook แบบ Meow Reel Studio)

โปรเจกต์นี้รองรับการแยก **Code (Git/GitHub)** กับ **Data & Media (Google Drive)** เหมือน Meow Reel Studio:
- **Code & Config**: เก็บบน GitHub (`.gitignore` ข้าม `.venv/`, `node_modules/`, `.env`, `storage/`, `exports/`, `*.db` ไว้แล้ว)
- **Data & Media (`DATA_DIR` บน Google Drive)**: เมื่อตั้งค่า `DATA_DIR` ใน `.env` แอปจะเก็บ `affiliate_studio.db`, `storage/`, `exports/` และ `bgm/` ไว้ในโฟลเดอร์ Google Drive เดียวกัน และแปลง Path ระหว่าง Windows (`D:\...`) กับ macOS (`/Users/...`) ให้อัตโนมัติ

> ⚠️ **ข้อควรระวังเรื่อง SQLite บน Google Drive:** ใช้ทีละเครื่องเท่านั้น — ปิดเซิร์ฟเวอร์ฝั่ง Windows และรอให้ Google Drive ซิงก์เสร็จก่อน แล้วค่อยเปิดใช้งานบน MacBook

---

## Quick Setup — Windows

### 1. Environment Variables
```powershell
Copy-Item .env.example .env
```
แก้ไข `.env` แล้วใส่ `GEMINI_API_KEY` (และ `DATA_DIR` ชี้ไปยังโฟลเดอร์ Google Drive เช่น `G:\My Drive\Affiliate Studio Data`)

### 2. Backend & Frontend Setup
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt
cd frontend; npm install; cd ..
```

### 3. Run One Command
```powershell
.\start.ps1
```

---

## Quick Setup — MacBook (macOS)

1. **ติดตั้งเครื่องมือพื้นฐาน (ทำครั้งเดียว):**
   - Python 3.11+ (`brew install python@3.11`)
   - Node.js 20+ (`brew install node`)
   - Google Drive for Desktop + Google Chrome
2. **Clone โปรเจกต์จาก GitHub ลง MacBook** (หรือคัดลอกโฟลเดอร์โค้ดที่ไม่รวม `.venv`/`node_modules`)
3. **ตั้งค่า `.env` บน MacBook:**
   ```bash
   cp .env.example .env
   ```
   แก้ไข `.env` โดยตั้งค่า `DATA_DIR` ชี้ไปที่โฟลเดอร์ Google Drive เดียวกันบน Mac เช่น:
   ```env
   DATA_DIR=/Users/<ชื่อผู้ใช้ของคุณ>/Library/CloudStorage/GoogleDrive-<อีเมล>/My Drive/Affiliate Studio Data
   ```
   *(ตั้งค่า Google Drive ให้โฟลเดอร์นี้เป็น "Available offline / เก็บไว้ในเครื่อง" เพื่อไม่ให้ไฟล์วิดีโอ/SQLite โหลดช้า)*
4. **ติดตั้งและเปิดใช้งานด้วยคำสั่งเดียว:**
   ```bash
   chmod +x start.sh Start-Affiliate-Studio.command
   ./Start-Affiliate-Studio.command
   ```
   *(หลังจากรันครั้งแรกเสร็จ รอบถัดไปสามารถ **ดับเบิลคลิกไฟล์ `Start-Affiliate-Studio.command` ใน Finder** เพื่อเปิดใช้งานได้ทันที)*
5. **Load Chrome Extension บน Mac:**
   - เปิด Google Chrome บน Mac → `chrome://extensions`
   - เปิด **Developer mode** → กด **Load unpacked** → เลือกโฟลเดอร์ `extension/`
   - ล็อกอิน Shopee / Shopee Affiliate ใน Chrome บน Mac ให้เรียบร้อย

---

- **Studio Dashboard:** `http://localhost:3000`
- **Backend API Docs:** `http://127.0.0.1:8000/docs`
- **Extension WebSocket:** `ws://localhost:8000/ws/extension`
