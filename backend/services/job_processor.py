import asyncio
import json
import uuid
from typing import Any, Optional
from sqlalchemy.orm import Session

from backend.models import ExtensionJob, Product, Project
from backend.platforms.registry import get_adapter
from backend.services.affiliate_subid import sanitize_sub_id
from backend.services.image_downloader import download_gallery_images
from backend.services.serializers import job_to_out, product_to_out, project_to_out


def _merge_product_record(
    db: Session,
    normalized: dict[str, Any],
    affiliate_link: Optional[str] = None,
    mark_used: bool = False,
) -> Product:
    platform = normalized.get("platform") or "shopee"
    item_id = normalized.get("item_id") or f"manual_{uuid.uuid4().hex[:10]}"

    product = (
        db.query(Product)
        .filter(Product.platform == platform, Product.item_id == str(item_id))
        .first()
    )

    gallery = normalized.get("gallery_images") or []
    specs = normalized.get("specs") or {}

    if not product:
        product = Product(
            platform=platform,
            item_id=str(item_id),
            shop_id=normalized.get("shop_id"),
            title=normalized.get("title") or f"Shopee Product {item_id}",
            price=normalized.get("price"),
            price_text=normalized.get("price_text"),
            cover_image_url=normalized.get("cover_image_url") or (gallery[0] if gallery else None),
            product_url=normalized.get("product_url"),
            affiliate_link=affiliate_link or normalized.get("affiliate_link"),
            description=normalized.get("description"),
            specs_json=json.dumps(specs, ensure_ascii=False),
            gallery_images_json=json.dumps(gallery, ensure_ascii=False),
            is_used_in_project=mark_used,
            details_fetched=bool(gallery or normalized.get("description")),
        )
        db.add(product)
    else:
        if normalized.get("shop_id"):
            product.shop_id = normalized["shop_id"]
        if normalized.get("title"):
            product.title = normalized["title"]
        if normalized.get("price") is not None:
            product.price = normalized["price"]
        if normalized.get("price_text"):
            product.price_text = normalized["price_text"]
        if normalized.get("cover_image_url"):
            product.cover_image_url = normalized["cover_image_url"]
        if normalized.get("product_url"):
            product.product_url = normalized["product_url"]
        if affiliate_link or normalized.get("affiliate_link"):
            product.affiliate_link = affiliate_link or normalized.get("affiliate_link")
        if normalized.get("description"):
            product.description = normalized["description"]
        if specs:
            product.specs_json = json.dumps(specs, ensure_ascii=False)
        if gallery:
            product.gallery_images_json = json.dumps(gallery, ensure_ascii=False)
        if mark_used:
            product.is_used_in_project = True
        if gallery or normalized.get("description"):
            product.details_fetched = True

    db.commit()
    db.refresh(product)
    return product


async def apply_job_result(
    db: Session,
    job: ExtensionJob,
    success: bool,
    data: Optional[dict[str, Any]] = None,
    error_message: Optional[str] = None,
    captcha_required: bool = False,
    captcha_url: Optional[str] = None,
    tab_id: Optional[int] = None,
) -> dict[str, Any]:
    """Apply the outcome of an extension scraping/link-resolution job to DB and return event payload."""
    if tab_id is not None:
        job.tab_id = tab_id

    if captcha_required:
        job.status = "captcha_required"
        job.captcha_url = captcha_url
        job.error_message = error_message or "Shopee CAPTCHA/verification triggered. Please solve it in Chrome and resume."
        if job.project_id:
            project = db.query(Project).filter(Project.id == job.project_id).first()
            if project:
                project.status = "captcha_blocked"
                project.error_message = job.error_message
        db.commit()
        db.refresh(job)
        return {
            "event": "job_captcha",
            "job": job_to_out(job).model_dump(mode="json"),
        }

    if not success or not data:
        job.status = "failed"
        job.error_message = error_message or "Extension job failed without data"
        if job.project_id:
            project = db.query(Project).filter(Project.id == job.project_id).first()
            if project:
                project.status = "error"
                project.error_message = job.error_message
        db.commit()
        db.refresh(job)
        return {
            "event": "job_failed",
            "job": job_to_out(job).model_dump(mode="json"),
        }

    payload = json.loads(job.payload_json or "{}")
    platform = payload.get("platform") or "shopee"
    adapter = get_adapter(platform)
    normalized = adapter.normalize_scraped_product(data)

    # For RESOLVE_AND_SCRAPE_LINK (Mode A), preserve the pasted shortlink/URL as affiliate_link
    pasted_affiliate_link = payload.get("affiliate_link") or data.get("affiliate_link")
    if job.job_type == "RESOLVE_AND_SCRAPE_LINK" and payload.get("url"):
        pasted_affiliate_link = payload["url"]

    link_shopee = (data.get("affiliate_link_shopee") or "").strip() or None
    link_fb = (data.get("affiliate_link_fb") or "").strip() or None
    sub_id_1 = sanitize_sub_id(data.get("sub_id_1") or payload.get("sub_id_1") or "") or None
    offer_debug = data.get("offer_debug")
    primary_affiliate_link = pasted_affiliate_link or link_shopee or link_fb
    links_only = bool(payload.get("links_only"))

    if job.job_type == "FETCH_AFFILIATE_LINK_AND_GALLERY":
        print(
            f"[Affiliate Dual Links] job={job.job_id} sub1={sub_id_1} shopee={link_shopee} fb={link_fb} debug={offer_debug}",
            flush=True,
        )

    product: Optional[Product] = None
    if job.product_id:
        product = db.query(Product).filter(Product.id == job.product_id).first()

    if product:
        if not links_only:
            if normalized.get("shop_id"):
                product.shop_id = normalized["shop_id"]
            if normalized.get("title"):
                product.title = normalized["title"]
            if normalized.get("price") is not None:
                product.price = normalized["price"]
            if normalized.get("price_text"):
                product.price_text = normalized["price_text"]
            if normalized.get("product_url"):
                product.product_url = normalized["product_url"]
            if normalized.get("description"):
                product.description = normalized["description"]
            if normalized.get("specs"):
                product.specs_json = json.dumps(normalized["specs"], ensure_ascii=False)
            if normalized.get("gallery_images"):
                product.gallery_images_json = json.dumps(normalized["gallery_images"], ensure_ascii=False)
                if not product.cover_image_url:
                    product.cover_image_url = normalized["gallery_images"][0]
            product.details_fetched = True
        if primary_affiliate_link:
            product.affiliate_link = primary_affiliate_link
        if link_shopee:
            product.affiliate_link_shopee = link_shopee
        if link_fb:
            product.affiliate_link_fb = link_fb
        if sub_id_1:
            product.affiliate_sub_id_1 = sub_id_1
        db.commit()
        db.refresh(product)
    else:
        product = _merge_product_record(
            db,
            normalized,
            affiliate_link=primary_affiliate_link,
            mark_used=bool(job.project_id),
        )
        if link_shopee:
            product.affiliate_link_shopee = link_shopee
        if link_fb:
            product.affiliate_link_fb = link_fb
        if sub_id_1:
            product.affiliate_sub_id_1 = sub_id_1
        db.commit()
        db.refresh(product)
        job.product_id = product.id

    if not links_only:
        gallery_urls = normalized.get("gallery_images") or []
        if not gallery_urls:
            fallback_cover = normalized.get("cover_image_url") or (product.cover_image_url if product else None)
            if fallback_cover:
                upgraded_cover = adapter.upgrade_image_url(fallback_cover)
                if upgraded_cover:
                    gallery_urls = [upgraded_cover]
        await download_gallery_images(db, product, gallery_urls, project_id=job.project_id)

    # Sync newly fetched affiliate links to any existing projects linked to this product
    if product and (primary_affiliate_link or link_shopee or link_fb or sub_id_1):
        linked_projects = db.query(Project).filter(Project.product_id == product.id).all()
        for lp in linked_projects:
            if primary_affiliate_link and (not lp.affiliate_link or lp.id == job.project_id or link_shopee):
                lp.affiliate_link = primary_affiliate_link
            if link_shopee:
                lp.affiliate_link_shopee = link_shopee
            if link_fb:
                lp.affiliate_link_fb = link_fb
            if sub_id_1:
                lp.affiliate_sub_id_1 = sub_id_1

    project_out = None
    if job.project_id:
        project = db.query(Project).filter(Project.id == job.project_id).first()
        if project:
            project.product_id = product.id
            product.is_used_in_project = True
            if not links_only and product.title:
                project.name = product.title[:250]
            if primary_affiliate_link:
                project.affiliate_link = primary_affiliate_link
            if link_shopee:
                project.affiliate_link_shopee = link_shopee
            if link_fb:
                project.affiliate_link_fb = link_fb
            if sub_id_1:
                project.affiliate_sub_id_1 = sub_id_1
            project.error_message = None
            if not links_only:
                if project.auto_pipeline_mode == "auto":
                    from backend.services.gemini_client import get_gemini_api_key
                    from backend.services.phase2_pipeline import execute_full_phase2_pipeline

                    api_key = get_gemini_api_key()
                    if api_key and api_key != "your_gemini_api_key_here":
                        project.status = "researching"
                        asyncio.create_task(execute_full_phase2_pipeline(project.id))
                    else:
                        project.status = "ready_for_script"
                else:
                    project.status = "ready_for_script"
            db.commit()
            db.refresh(project)
            project_out = project_to_out(project).model_dump(mode="json")

    job.status = "completed"
    job.result_json = json.dumps(normalized, ensure_ascii=False)
    job.error_message = None
    db.commit()
    db.refresh(job)
    db.refresh(product)

    return {
        "event": "job_completed",
        "job": job_to_out(job).model_dump(mode="json"),
        "product": product_to_out(product).model_dump(mode="json"),
        "project": project_out,
        "offer_debug": offer_debug,
    }
