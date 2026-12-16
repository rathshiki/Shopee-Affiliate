from abc import ABC, abstractmethod
from typing import Any, Optional


class PlatformAdapter(ABC):
    """Base adapter interface for affiliate platforms (Shopee, Lazada, TikTok Shop)."""

    platform_name: str = "base"

    @abstractmethod
    def is_supported_url(self, url: str) -> bool:
        """Return True if the URL belongs to this platform."""

    @abstractmethod
    def is_short_affiliate_link(self, url: str) -> bool:
        """Return True if the URL is a short affiliate redirect link."""

    @abstractmethod
    def parse_ids_from_url(self, url: str) -> tuple[Optional[str], Optional[str]]:
        """Return (shop_id, item_id) extracted from a platform URL if available."""

    @abstractmethod
    def normalize_offer_item(self, raw_item: dict[str, Any]) -> Optional[dict[str, Any]]:
        """Normalize a raw offer item (from API intercept or DOM scrape) into canonical dict."""

    @abstractmethod
    def normalize_scraped_product(self, raw_payload: dict[str, Any]) -> dict[str, Any]:
        """Normalize scraped product page details into canonical dict."""
