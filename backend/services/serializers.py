import json
from typing import Any, Optional

from backend.models import ExtensionJob, Product, ProductAsset, Project
from backend.schemas import ExtensionJobOut, ProductAssetOut, ProductOut, ProjectOut


def safe_json_loads(raw: Optional[str], default: Any = None) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def asset_to_out(asset: ProductAsset) -> ProductAssetOut:
    return ProductAssetOut.model_validate(asset)


def product_to_out(product: Product) -> ProductOut:
    return ProductOut(
        id=product.id,
        platform=product.platform,
        item_id=product.item_id,
        shop_id=product.shop_id,
        title=product.title,
        price=product.price,
        price_text=product.price_text,
        commission_rate=product.commission_rate,
        estimated_commission=product.estimated_commission,
        sales_count=product.sales_count,
        sales_text=product.sales_text,
        rating=product.rating,
        cover_image_url=product.cover_image_url,
        product_url=product.product_url,
        affiliate_link=product.affiliate_link,
        affiliate_link_shopee=product.affiliate_link_shopee,
        affiliate_link_fb=product.affiliate_link_fb,
        affiliate_sub_id_1=product.affiliate_sub_id_1,
        description=product.description,
        specs=safe_json_loads(product.specs_json, {}),
        gallery_images=safe_json_loads(product.gallery_images_json, []),
        is_used_in_project=product.is_used_in_project,
        details_fetched=product.details_fetched,
        created_at=product.created_at,
        updated_at=product.updated_at,
        assets=[asset_to_out(a) for a in (product.assets or [])],
    )


def project_to_out(project: Project) -> ProjectOut:
    return ProjectOut(
        id=project.id,
        product_id=project.product_id,
        name=project.name,
        platform=project.platform,
        entry_mode=project.entry_mode,
        auto_pipeline_mode=project.auto_pipeline_mode,
        status=project.status,
        source_input_url=project.source_input_url,
        affiliate_link=project.affiliate_link,
        affiliate_link_shopee=project.affiliate_link_shopee,
        affiliate_link_fb=project.affiliate_link_fb,
        affiliate_sub_id_1=project.affiliate_sub_id_1,
        audio_mode=project.audio_mode,
        visual_preset=project.visual_preset,
        scene_background=project.scene_background,
        headline_mode=project.headline_mode or "per_shot",
        independent_headlines=safe_json_loads(project.independent_headlines_json, []),
        custom_script=project.custom_script,
        voiceover_recommendation=project.voiceover_recommendation,
        voiceover_reason=project.voiceover_reason,
        research_summary=safe_json_loads(project.research_summary_json, None),
        storyboard_3shot=safe_json_loads(project.storyboard_3shot_json, None),
        storyboard_multishot=safe_json_loads(project.storyboard_multishot_json, None),
        srt_content=project.srt_content,
        audio_path=project.audio_path,
        export_dir=project.export_dir,
        error_message=project.error_message,
        created_at=project.created_at,
        updated_at=project.updated_at,
        product=product_to_out(project.product) if project.product else None,
        assets=[asset_to_out(a) for a in (project.assets or [])],
    )


def job_to_out(job: ExtensionJob) -> ExtensionJobOut:
    return ExtensionJobOut(
        id=job.id,
        job_id=job.job_id,
        job_type=job.job_type,
        status=job.status,
        payload=safe_json_loads(job.payload_json, {}),
        result=safe_json_loads(job.result_json, None),
        error_message=job.error_message,
        tab_id=job.tab_id,
        captcha_url=job.captcha_url,
        project_id=job.project_id,
        product_id=job.product_id,
        created_at=job.created_at,
        updated_at=job.updated_at,
    )
