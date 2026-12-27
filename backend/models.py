from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from backend.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        UniqueConstraint("platform", "item_id", name="uq_platform_item_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    platform = Column(String(32), nullable=False, default="shopee", index=True)
    item_id = Column(String(64), nullable=False, index=True)
    shop_id = Column(String(64), nullable=True, index=True)
    title = Column(String(512), nullable=False)
    price = Column(Float, nullable=True)
    price_text = Column(String(64), nullable=True)
    commission_rate = Column(Float, nullable=True, index=True)  # percentage, e.g., 12.5 for 12.5%
    estimated_commission = Column(Float, nullable=True, index=True)  # THB
    sales_count = Column(Integer, nullable=True, index=True)
    sales_text = Column(String(64), nullable=True)
    rating = Column(Float, nullable=True)
    cover_image_url = Column(Text, nullable=True)
    product_url = Column(Text, nullable=True)
    affiliate_link = Column(Text, nullable=True)
    affiliate_link_shopee = Column(Text, nullable=True)
    affiliate_link_fb = Column(Text, nullable=True)
    affiliate_sub_id_1 = Column(String(100), nullable=True)
    description = Column(Text, nullable=True)
    specs_json = Column(Text, nullable=True)  # JSON object or list
    gallery_images_json = Column(Text, nullable=True)  # JSON list of image URLs
    raw_payload_json = Column(Text, nullable=True)
    is_used_in_project = Column(Boolean, nullable=False, default=False, index=True)
    details_fetched = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    projects = relationship("Project", back_populates="product")
    assets = relationship("ProductAsset", back_populates="product", cascade="all, delete-orphan")


class Project(Base):
    __tablename__ = "projects"

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="SET NULL"), nullable=True, index=True)
    name = Column(String(256), nullable=False)
    platform = Column(String(32), nullable=False, default="shopee")
    entry_mode = Column(String(32), nullable=False, default="manual_link")  # manual_link | offer_fetch
    auto_pipeline_mode = Column(String(32), nullable=False, default="auto")  # auto | manual_script
    status = Column(String(48), nullable=False, default="draft", index=True)
    # statuses: draft | scraping | captcha_blocked | ready_for_script | researching | scripting | rendering | completed | error

    source_input_url = Column(Text, nullable=True)
    affiliate_link = Column(Text, nullable=True)
    affiliate_link_shopee = Column(Text, nullable=True)
    affiliate_link_fb = Column(Text, nullable=True)
    affiliate_sub_id_1 = Column(String(100), nullable=True)

    # Studio preferences (Phase 2 & 3 ready)
    audio_mode = Column(String(32), nullable=False, default="auto")  # auto | with_voiceover | no_voiceover
    visual_preset = Column(String(128), nullable=False, default="Full Review Showcase")
    scene_background = Column(Text, nullable=True)
    headline_mode = Column(String(32), nullable=False, default="per_shot")  # per_shot | independent
    independent_headlines_json = Column(Text, nullable=True)
    custom_script = Column(Text, nullable=True)

    # AI Pipeline outputs (Phase 2 & 3)
    voiceover_recommendation = Column(String(32), nullable=True)  # with_voiceover | no_voiceover
    voiceover_reason = Column(Text, nullable=True)
    research_summary_json = Column(Text, nullable=True)
    storyboard_3shot_json = Column(Text, nullable=True)
    storyboard_multishot_json = Column(Text, nullable=True)
    srt_content = Column(Text, nullable=True)
    audio_path = Column(Text, nullable=True)
    export_dir = Column(Text, nullable=True)
    error_message = Column(Text, nullable=True)

    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    product = relationship("Product", back_populates="projects")
    assets = relationship("ProductAsset", back_populates="project", cascade="all, delete-orphan")
    jobs = relationship("ExtensionJob", back_populates="project")


class ProductAsset(Base):
    __tablename__ = "product_assets"

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True)
    source_type = Column(String(32), nullable=False, default="gallery")  # gallery | search | upload | generated_keyframe
    source_url = Column(Text, nullable=True)
    local_path = Column(Text, nullable=True)
    public_url = Column(Text, nullable=True)
    angle_type = Column(String(64), nullable=True)  # Front Hero Shot | Side/3-4 Angle | Back/Label | Usage
    clarity_score = Column(Float, nullable=True)
    is_hero = Column(Boolean, nullable=False, default=False)
    is_pinned = Column(Boolean, nullable=False, default=True)
    qa_status = Column(String(32), nullable=True)  # pending | passed | warning
    qa_notes = Column(Text, nullable=True)
    shot_mode = Column(String(32), nullable=True)  # 3shot | multishot
    shot_number = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    product = relationship("Product", back_populates="assets")
    project = relationship("Project", back_populates="assets")


class ExtensionJob(Base):
    __tablename__ = "extension_jobs"

    id = Column(Integer, primary_key=True, index=True)
    job_id = Column(String(64), unique=True, nullable=False, index=True)
    job_type = Column(String(64), nullable=False)  # RESOLVE_AND_SCRAPE_LINK | FETCH_AFFILIATE_LINK_AND_GALLERY
    status = Column(String(32), nullable=False, default="queued", index=True)
    # queued | dispatched | running | captcha_required | completed | failed
    payload_json = Column(Text, nullable=False)
    result_json = Column(Text, nullable=True)
    error_message = Column(Text, nullable=True)
    tab_id = Column(Integer, nullable=True)
    captcha_url = Column(Text, nullable=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="SET NULL"), nullable=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    project = relationship("Project", back_populates="jobs")


class AppSetting(Base):
    __tablename__ = "app_settings"

    key = Column(String(64), primary_key=True, index=True)
    value = Column(Text, nullable=True)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)
