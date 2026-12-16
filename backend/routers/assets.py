from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.models import ProductAsset
from backend.schemas import AssetPinUpdateRequest, ProductAssetOut
from backend.services.serializers import asset_to_out

router = APIRouter(prefix="/api/assets", tags=["assets"])


@router.patch("/{asset_id}", response_model=ProductAssetOut)
def update_asset_pin(
    asset_id: int,
    req: AssetPinUpdateRequest,
    db: Session = Depends(get_db),
):
    asset = db.query(ProductAsset).filter(ProductAsset.id == asset_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")

    asset.is_pinned = req.is_pinned
    db.commit()
    db.refresh(asset)
    return asset_to_out(asset)


@router.post("/{asset_id}/set-hero", response_model=ProductAssetOut)
def set_hero_asset(asset_id: int, db: Session = Depends(get_db)):
    asset = db.query(ProductAsset).filter(ProductAsset.id == asset_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")

    siblings_query = db.query(ProductAsset)
    if asset.project_id:
        siblings_query = siblings_query.filter(ProductAsset.project_id == asset.project_id)
    elif asset.product_id:
        siblings_query = siblings_query.filter(ProductAsset.product_id == asset.product_id)

    for sib in siblings_query.all():
        sib.is_hero = sib.id == asset.id

    asset.is_hero = True
    asset.is_pinned = True
    db.commit()
    db.refresh(asset)
    return asset_to_out(asset)


@router.delete("/{asset_id}")
def delete_asset(asset_id: int, db: Session = Depends(get_db)):
    asset = db.query(ProductAsset).filter(ProductAsset.id == asset_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found")
    db.delete(asset)
    db.commit()
    return {"status": "deleted", "asset_id": asset_id}
