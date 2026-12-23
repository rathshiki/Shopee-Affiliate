import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Optional

from sqlalchemy.orm import Session

from backend.config import settings
from backend.models import Product, ProductAsset, Project


def sanitize_folder_segment(name: Optional[str], max_len: int = 45) -> str:
    """Clean a product title or project name into a filesystem- and URL-safe folder segment."""
    cleaned = re.sub(r'[\\/:*?"<>|%#?&]+', "", name or "")
    cleaned = re.sub(r"\s+", "_", cleaned.strip())
    cleaned = cleaned.strip("._ ")
    if not cleaned:
        return ""
    return cleaned[:max_len].strip("._ ")


def resolve_product_label(
    product: Optional[Product] = None,
    project: Optional[Project] = None,
) -> str:
    if product and product.title and not product.title.startswith("Shopee Item "):
        return product.title
    if project and getattr(project, "product", None) and project.product.title:
        return project.product.title
    if product and product.title:
        return product.title
    if project and project.name:
        return project.name
    return ""


def _rewrite_db_storage_prefix(
    db: Optional[Session],
    old_rel_prefix: str,
    new_rel_prefix: str,
    product_id: Optional[int] = None,
    project_id: Optional[int] = None,
) -> None:
    """Keep stored ProductAsset.local_path / public_url & Project.audio_path valid after renaming a legacy folder."""
    if db is None or old_rel_prefix == new_rel_prefix:
        return

    old_pub = f"/storage/{old_rel_prefix}/"
    new_pub = f"/storage/{new_rel_prefix}/"

    query = db.query(ProductAsset)
    if project_id is not None and product_id is not None:
        query = query.filter((ProductAsset.project_id == project_id) | (ProductAsset.product_id == product_id))
    elif project_id is not None:
        query = query.filter(ProductAsset.project_id == project_id)
    elif product_id is not None:
        query = query.filter(ProductAsset.product_id == product_id)
    else:
        return

    changed = False
    for asset in query.all():
        if asset.public_url and asset.public_url.startswith(old_pub):
            rel_tail = asset.public_url[len(old_pub) :]
            asset.public_url = new_pub + rel_tail
            asset.local_path = str((settings.storage_path / new_rel_prefix / rel_tail).resolve())
            changed = True

    if project_id is not None:
        proj = db.query(Project).filter(Project.id == project_id).first()
        if proj and proj.audio_path and proj.audio_path.startswith(old_pub):
            proj.audio_path = new_pub + proj.audio_path[len(old_pub) :]
            changed = True

    if changed:
        db.commit()


def _resolve_or_upgrade_dir(
    root: Path,
    prefix: str,
    slug: str,
    rel_group: str,
    db: Optional[Session] = None,
    product_id: Optional[int] = None,
    project_id: Optional[int] = None,
) -> tuple[str, Path]:
    root.mkdir(parents=True, exist_ok=True)
    desired_name = f"{prefix}_{slug}" if slug else prefix
    desired_dir = root / desired_name

    if desired_dir.exists():
        return desired_name, desired_dir

    # Reuse an existing named folder for the same item/project to avoid splitting files
    for child in sorted(root.iterdir(), key=lambda p: p.name):
        if child.is_dir() and child.name.startswith(f"{prefix}_"):
            return child.name, child

    legacy_dir = root / prefix
    if legacy_dir.exists() and desired_name != prefix:
        try:
            legacy_dir.rename(desired_dir)
            _rewrite_db_storage_prefix(
                db=db,
                old_rel_prefix=f"{rel_group}/{prefix}",
                new_rel_prefix=f"{rel_group}/{desired_name}",
                product_id=product_id,
                project_id=project_id,
            )
            return desired_name, desired_dir
        except OSError:
            return prefix, legacy_dir

    desired_dir.mkdir(parents=True, exist_ok=True)
    return desired_name, desired_dir


def get_product_folder_info(
    product: Optional[Product] = None,
    project: Optional[Project] = None,
    db: Optional[Session] = None,
) -> tuple[str, Path]:
    """Return (folder_name, absolute_path) inside storage/products/, including product name."""
    prod = product or (project.product if project else None)
    if prod and prod.item_id:
        prefix = f"{prod.platform}_{prod.item_id}"
    elif project is not None:
        prefix = f"project_{project.id}"
    else:
        prefix = "misc_product"

    slug = sanitize_folder_segment(resolve_product_label(prod, project), max_len=45)
    return _resolve_or_upgrade_dir(
        root=settings.storage_path / "products",
        prefix=prefix,
        slug=slug,
        rel_group="products",
        db=db,
        product_id=prod.id if prod else None,
        project_id=project.id if project else None,
    )


def get_project_folder_info(
    project: Project,
    db: Optional[Session] = None,
) -> tuple[str, Path]:
    """Return (folder_name, absolute_path) inside storage/projects/, including product name."""
    prefix = f"project_{project.id}"
    slug = sanitize_folder_segment(resolve_product_label(project.product, project), max_len=45)
    return _resolve_or_upgrade_dir(
        root=settings.storage_path / "projects",
        prefix=prefix,
        slug=slug,
        rel_group="projects",
        db=db,
        product_id=project.product_id,
        project_id=project.id,
    )


def open_folder_in_os(target_dir: Path) -> bool:
    """Open a local/synced folder in Windows Explorer, macOS Finder, or Linux file manager."""
    resolved = target_dir.resolve()
    resolved.mkdir(parents=True, exist_ok=True)
    try:
        if os.name == "nt":
            os.startfile(str(resolved))  # type: ignore[attr-defined]
            return True
        if sys.platform == "darwin":
            subprocess.Popen(["open", str(resolved)])
            return True
        subprocess.Popen(["xdg-open", str(resolved)])
        return True
    except Exception:
        return False
