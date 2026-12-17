import json
import uuid
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from sqlalchemy import asc, desc, or_
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.models import ExtensionJob, Product
from backend.platforms.registry import get_adapter
from backend.schemas import FetchAffiliateLinksRequest, ProductIngestRequest, ProductOut
from backend.services.affiliate_subid import generate_product_sub_id_1, sanitize_sub_id
from backend.services.serializers import job_to_out, product_to_out
from backend.ws_manager import ws_hub

router = APIRouter(prefix="/api/products", tags=["products"])


@router.post("/ingest")
async def ingest_products(payload: ProductIngestRequest, db: Session = Depends(get_db)):
    adapter = get_adapter(payload.platform)
    inserted = 0
    updated = 0
    ingested_ids: list[int] = []

    for raw in payload.items:
        norm = adapter.normalize_offer_item(raw)
        if not norm:
            continue

        existing = (
            db.query(Product)
            .filter(Product.platform == norm["platform"], Product.item_id == norm["item_id"])
            .first()
        )

        if not existing:
            product = Product(
                platform=norm["platform"],
                item_id=norm["item_id"],
                shop_id=norm.get("shop_id"),
                title=norm["title"],
                price=norm.get("price"),
                price_text=norm.get("price_text"),
                commission_rate=norm.get("commission_rate"),
                estimated_commission=norm.get("estimated_commission"),
                sales_count=norm.get("sales_count"),
                sales_text=norm.get("sales_text"),
                rating=norm.get("rating"),
                cover_image_url=norm.get("cover_image_url"),
                product_url=norm.get("product_url"),
                affiliate_link=norm.get("affiliate_link"),
                raw_payload_json=json.dumps(norm.get("raw_payload") or {}, ensure_ascii=False),
            )
            db.add(product)
            db.flush()
            inserted += 1
            ingested_ids.append(product.id)
        else:
            existing.title = norm["title"] or existing.title
            if norm.get("shop_id"):
                existing.shop_id = norm["shop_id"]
            if norm.get("price") is not None:
                existing.price = norm["price"]
            if norm.get("price_text"):
                existing.price_text = norm["price_text"]
            if norm.get("commission_rate") is not None:
                existing.commission_rate = norm["commission_rate"]
            if norm.get("estimated_commission") is not None:
                existing.estimated_commission = norm["estimated_commission"]
            if norm.get("sales_count") is not None:
                existing.sales_count = norm["sales_count"]
            if norm.get("sales_text"):
                existing.sales_text = norm["sales_text"]
            if norm.get("rating") is not None:
                existing.rating = norm["rating"]
            if norm.get("cover_image_url"):
                existing.cover_image_url = norm["cover_image_url"]
            if norm.get("product_url"):
                existing.product_url = norm["product_url"]
            if norm.get("affiliate_link"):
                existing.affiliate_link = norm["affiliate_link"]
            existing.raw_payload_json = json.dumps(norm.get("raw_payload") or {}, ensure_ascii=False)
            updated += 1
            ingested_ids.append(existing.id)

    db.commit()

    await ws_hub.broadcast_dashboard({
        "event": "products_ingested",
        "inserted": inserted,
        "updated": updated,
        "total": inserted + updated,
    })

    return {
        "status": "ok",
        "inserted": inserted,
        "updated": updated,
        "total": inserted + updated,
        "product_ids": ingested_ids,
    }


@router.get("", response_model=list[ProductOut])
def list_products(
    q: Optional[str] = Query(default=None),
    platform: Optional[str] = Query(default=None),
    sort_by: str = Query(default="newest"),  # commission_rate | estimated_commission | sales_count | newest
    sort_dir: str = Query(default="desc"),
    min_commission_rate: Optional[float] = Query(default=None),
    hide_used: bool = Query(default=False),
    limit: int = Query(default=100, le=300),
    db: Session = Depends(get_db),
):
    query = db.query(Product)

    if platform:
        query = query.filter(Product.platform == platform)
    if q:
        pattern = f"%{q.strip()}%"
        query = query.filter(
            or_(
                Product.title.ilike(pattern),
                Product.item_id.ilike(pattern),
            )
        )
    if min_commission_rate is not None:
        query = query.filter(Product.commission_rate >= min_commission_rate)
    if hide_used:
        query = query.filter(Product.is_used_in_project.is_(False))

    order_fn = desc if sort_dir.lower() == "desc" else asc
    if sort_by == "commission_rate":
        query = query.order_by(order_fn(Product.commission_rate), desc(Product.updated_at))
    elif sort_by == "estimated_commission":
        query = query.order_by(order_fn(Product.estimated_commission), desc(Product.updated_at))
    elif sort_by == "sales_count":
        query = query.order_by(order_fn(Product.sales_count), desc(Product.updated_at))
    else:
        query = query.order_by(desc(Product.updated_at), desc(Product.id))

    products = query.limit(limit).all()
    return [product_to_out(p) for p in products]


@router.get("/{product_id}", response_model=ProductOut)
def get_product(product_id: int, db: Session = Depends(get_db)):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    return product_to_out(product)


@router.post("/{product_id}/fetch-details")
async def fetch_product_details(
    product_id: int,
    req: Optional[FetchAffiliateLinksRequest] = Body(default=None),
    db: Session = Depends(get_db),
):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    custom_sub1 = sanitize_sub_id(req.sub_id_1) if (req and req.sub_id_1) else ""
    sub_id_1 = custom_sub1 or await generate_product_sub_id_1(
        product.title, item_id=product.item_id, db=db
    )
    product.affiliate_sub_id_1 = sub_id_1

    job_id = f"job_{uuid.uuid4().hex[:12]}"
    payload = {
        "platform": product.platform,
        "item_id": product.item_id,
        "shop_id": product.shop_id,
        "product_url": product.product_url,
        "offer_url": f"https://affiliate.shopee.co.th/offer/product_offer/{product.item_id}",
        "title": product.title,
        "sub_id_1": sub_id_1,
        "sub_id_2_list": ["Shopee", "FB"],
        "links_only": bool(req and req.links_only),
    }
    job = ExtensionJob(
        job_id=job_id,
        job_type="FETCH_AFFILIATE_LINK_AND_GALLERY",
        status="queued",
        payload_json=json.dumps(payload, ensure_ascii=False),
        product_id=product.id,
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    # Dispatches with randomized 2-5 second human-like delay
    dispatched = await ws_hub.dispatch_job(job.job_id, human_delay=True)

    return {
        "status": "queued",
        "extension_connected": dispatched,
        "sub_id_1": sub_id_1,
        "job": job_to_out(job).model_dump(mode="json"),
    }
