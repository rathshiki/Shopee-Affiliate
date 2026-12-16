import hashlib
from pathlib import Path
from typing import Optional

import httpx
from sqlalchemy.orm import Session

from backend.config import settings
from backend.models import Product, ProductAsset


def _guess_extension(content_type: str, url: str) -> str:
    ct = (content_type or "").lower()
    if "png" in ct or url.lower().endswith(".png"):
        return ".png"
    if "webp" in ct or url.lower().endswith(".webp"):
        return ".webp"
    return ".jpg"


async def download_gallery_images(
    db: Session,
    product: Product,
    image_urls: list[str],
    project_id: Optional[int] = None,
) -> list[ProductAsset]:
    """Download product gallery images locally into storage/products/<platform>_<item_id>/."""
    if not image_urls:
        return []

    folder_name = f"{product.platform}_{product.item_id}"
    target_dir = settings.storage_path / "products" / folder_name
    target_dir.mkdir(parents=True, exist_ok=True)

    existing_assets = (
        db.query(ProductAsset)
        .filter(ProductAsset.product_id == product.id, ProductAsset.source_type == "gallery")
        .all()
    )
    existing_by_url = {a.source_url: a for a in existing_assets if a.source_url}

    created_or_existing: list[ProductAsset] = []

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Referer": "https://shopee.co.th/",
    }

    async with httpx.AsyncClient(timeout=15.0, follow_redirects=True, headers=headers) as client:
        for idx, url in enumerate(image_urls[:20]):
            if not url or not url.startswith("http"):
                continue

            if url in existing_by_url:
                asset = existing_by_url[url]
                if project_id and not asset.project_id:
                    asset.project_id = project_id
                created_or_existing.append(asset)
                continue

            url_hash = hashlib.sha1(url.encode("utf-8")).hexdigest()[:12]
            try:
                resp = await client.get(url)
                if resp.status_code != 200 or not resp.content:
                    continue
                ext = _guess_extension(resp.headers.get("content-type", ""), url)
                filename = f"img_{idx + 1:02d}_{url_hash}{ext}"
                file_path = target_dir / filename
                file_path.write_bytes(resp.content)
                public_url = f"/storage/products/{folder_name}/{filename}"
            except Exception:
                # Keep remote URL reference even if offline/blocked in sandbox
                file_path = None
                public_url = url

            asset = ProductAsset(
                product_id=product.id,
                project_id=project_id,
                source_type="gallery",
                source_url=url,
                local_path=str(file_path) if file_path else None,
                public_url=public_url,
                is_hero=(idx == 0),
                is_pinned=True,
                qa_status="pending",
            )
            db.add(asset)
            created_or_existing.append(asset)

    db.commit()
    for a in created_or_existing:
        db.refresh(a)
    return created_or_existing
