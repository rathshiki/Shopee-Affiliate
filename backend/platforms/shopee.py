import re
from typing import Any, Optional
from urllib.parse import urlparse

from backend.platforms.base import PlatformAdapter


class ShopeeAdapter(PlatformAdapter):
    platform_name = "shopee"

    _SHORTLINK_HOSTS = {"s.shopee.co.th", "shp.ee"}
    _SHOPEE_HOSTS = {"shopee.co.th", "www.shopee.co.th", "affiliate.shopee.co.th", "s.shopee.co.th", "shp.ee"}

    def is_supported_url(self, url: str) -> bool:
        try:
            host = (urlparse(url.strip()).hostname or "").lower()
            return any(host == h or host.endswith(".shopee.co.th") for h in self._SHOPEE_HOSTS)
        except Exception:
            return False

    def is_short_affiliate_link(self, url: str) -> bool:
        try:
            host = (urlparse(url.strip()).hostname or "").lower()
            return host in self._SHORTLINK_HOSTS
        except Exception:
            return False

    def parse_ids_from_url(self, url: str) -> tuple[Optional[str], Optional[str]]:
        if not url:
            return None, None

        # Pattern 1: https://shopee.co.th/product/<shop_id>/<item_id>
        m = re.search(r"/product/(\d+)/(\d+)", url)
        if m:
            return m.group(1), m.group(2)

        # Pattern 2: https://shopee.co.th/<slug>-i.<shop_id>.<item_id>
        m = re.search(r"-i\.(\d+)\.(\d+)", url)
        if m:
            return m.group(1), m.group(2)

        # Pattern 3: https://affiliate.shopee.co.th/offer/product_offer/<item_id>
        m = re.search(r"/offer/product_offer/(\d+)", url)
        if m:
            return None, m.group(1)

        # Pattern 4: query params item_id / shop_id / itemid / shopid
        shop_match = re.search(r"(?:shop_id|shopid)=(\d+)", url, re.IGNORECASE)
        item_match = re.search(r"(?:item_id|itemid)=(\d+)", url, re.IGNORECASE)
        if item_match:
            return (shop_match.group(1) if shop_match else None), item_match.group(1)

        return None, None

    _NON_PRODUCT_IMG_RE = re.compile(
        r"(?:bank|kbank|kasikorn|scb|bbl|bangkok[_-]?bank|krungsri|krungthai|ktb|ttb|tmb|"
        r"thanachart|uob|citi|gsb|baac|aeon|firstchoice|ktc|visa|mastercard|jcb|amex|"
        r"unionpay|promptpay|spaylater|shopeepay|truemoney|payment|installment|"
        r"logistics|shipping|courier|flash|kerry|spx|jnt|ninjavan|dhl|thailandpost|"
        r"guarantee|verified|mall[_-]?badge|preferred|footer|favicon|sprite|flag|avatar|"
        r"deo\.shopeemobile\.com|pcmall-live-sg|/assets/)",
        re.IGNORECASE,
    )

    @classmethod
    def is_likely_non_product_image(cls, url: Optional[str]) -> bool:
        if not url or not isinstance(url, str):
            return True
        low = url.strip().lower()
        if not low or low.startswith("data:") or ".svg" in low or low.endswith(".gif"):
            return True
        return bool(cls._NON_PRODUCT_IMG_RE.search(low))

    @classmethod
    def upgrade_image_url(cls, url: Optional[str]) -> Optional[str]:
        if not url or not isinstance(url, str):
            return None
        cleaned = url.strip()
        if not cleaned:
            return None
        if cleaned.startswith("//"):
            cleaned = "https:" + cleaned
        elif not cleaned.startswith("http") and "susercontent" not in cleaned and "/" not in cleaned:
            # Bare Shopee image hash
            cleaned = f"https://down-th.img.susercontent.com/file/{cleaned}"
        # Strip _tn suffix from Shopee CDN image URLs to obtain full resolution
        cleaned = re.sub(r"_tn(\.[a-zA-Z0-9]+)?$", r"\1", cleaned)
        if cls.is_likely_non_product_image(cleaned):
            return None
        return cleaned

    @staticmethod
    def parse_number(value: Any) -> Optional[float]:
        if value is None:
            return None
        if isinstance(value, (int, float)):
            return float(value)
        if isinstance(value, str):
            s = value.strip().replace(",", "").replace("฿", "").replace("THB", "")
            # Handle range like "199 - 299" -> take first number
            m = re.search(r"(\d+(?:\.\d+)?)", s)
            if m:
                try:
                    return float(m.group(1))
                except ValueError:
                    return None
        return None

    @staticmethod
    def parse_commission_rate(value: Any) -> Optional[float]:
        if value is None:
            return None
        if isinstance(value, (int, float)):
            num = float(value)
            # Shopee API sometimes gives 0.125 (12.5%) or 1250 (basis points) or 12.5
            if 0 < num < 1:
                return round(num * 100, 2)
            return round(num, 2)
        if isinstance(value, str):
            m = re.search(r"(\d+(?:\.\d+)?)", value.replace(",", ""))
            if m:
                return round(float(m.group(1)), 2)
        return None

    @staticmethod
    def parse_sales_count(value: Any) -> Optional[int]:
        if value is None:
            return None
        if isinstance(value, int):
            return value
        if isinstance(value, float):
            return int(value)
        if isinstance(value, str):
            s = value.strip().lower().replace(",", "").replace("+", "")
            multiplier = 1
            if "พัน" in s or "k" in s:
                multiplier = 1000
            elif "หมื่น" in s:
                multiplier = 10000
            elif "แสน" in s:
                multiplier = 100000
            elif "ล้าน" in s or "m" in s:
                multiplier = 1000000
            m = re.search(r"(\d+(?:\.\d+)?)", s)
            if m:
                return int(float(m.group(1)) * multiplier)
        return None

    def normalize_offer_item(self, raw_item: dict[str, Any]) -> Optional[dict[str, Any]]:
        if not isinstance(raw_item, dict):
            return None

        # Support nested Shopee API structures (e.g. item_basic, batch_item_for_item_card_full, etc.)
        batch_card = raw_item.get("batch_item_for_item_card_full") or raw_item.get("item_card") or {}
        item_basic = raw_item.get("item_basic") or batch_card or raw_item

        item_id = (
            raw_item.get("item_id")
            or raw_item.get("itemid")
            or item_basic.get("item_id")
            or item_basic.get("itemid")
        )
        shop_id = (
            raw_item.get("shop_id")
            or raw_item.get("shopid")
            or item_basic.get("shop_id")
            or item_basic.get("shopid")
        )

        product_url = raw_item.get("product_url") or raw_item.get("productLink") or raw_item.get("link")
        if (not item_id or not shop_id) and product_url:
            parsed_shop, parsed_item = self.parse_ids_from_url(product_url)
            shop_id = shop_id or parsed_shop
            item_id = item_id or parsed_item

        if not item_id:
            return None

        item_id_str = str(item_id)
        shop_id_str = str(shop_id) if shop_id is not None else None

        title = (
            raw_item.get("title")
            or raw_item.get("item_name")
            or raw_item.get("productName")
            or item_basic.get("name")
            or f"Shopee Item {item_id_str}"
        )

        # Shopee API price is often scaled by 100000
        raw_price = raw_item.get("price") or item_basic.get("price") or raw_item.get("price_min")
        price_text = raw_item.get("price_text") or (raw_price if isinstance(raw_price, str) else None)
        price = self.parse_number(raw_price)
        if price is not None and isinstance(raw_price, (int, float)) and price > 1_000_000:
            price = round(price / 100000.0, 2)
        if price is not None and not price_text:
            price_text = f"฿{price:,.2f}".rstrip("0").rstrip(".")

        comm_rate = self.parse_commission_rate(
            raw_item.get("commission_rate")
            or raw_item.get("commissionRate")
            or raw_item.get("comm_rate")
            or raw_item.get("default_commission_rate")
            or raw_item.get("seller_commission_rate")
        )

        est_comm = self.parse_number(
            raw_item.get("estimated_commission")
            or raw_item.get("commission")
            or raw_item.get("est_commission")
            or raw_item.get("commissionAmount")
        )
        if est_comm is not None and isinstance(
            raw_item.get("estimated_commission") or raw_item.get("commission"), (int, float)
        ) and est_comm > 1_000_000:
            est_comm = round(est_comm / 100000.0, 2)
        if est_comm is None and price is not None and comm_rate is not None:
            est_comm = round(price * (comm_rate / 100.0), 2)

        raw_sales = (
            raw_item.get("sales_count")
            or raw_item.get("sales")
            or raw_item.get("historical_sold")
            or item_basic.get("historical_sold")
            or item_basic.get("sold")
            or raw_item.get("sales_text")
        )
        sales_count = self.parse_sales_count(raw_sales)
        sales_text = raw_item.get("sales_text") or (str(raw_sales) if raw_sales is not None else None)

        rating = self.parse_number(
            raw_item.get("rating")
            or (item_basic.get("item_rating") or {}).get("rating_star")
        )

        cover_raw = (
            raw_item.get("cover_image_url")
            or raw_item.get("image_url")
            or raw_item.get("image")
            or item_basic.get("image")
        )
        if not cover_raw and isinstance(item_basic.get("images"), list) and item_basic["images"]:
            cover_raw = item_basic["images"][0]
        cover_image_url = self.upgrade_image_url(cover_raw)

        if not product_url:
            if shop_id_str:
                product_url = f"https://shopee.co.th/product/{shop_id_str}/{item_id_str}"
            else:
                product_url = f"https://affiliate.shopee.co.th/offer/product_offer/{item_id_str}"

        return {
            "platform": self.platform_name,
            "item_id": item_id_str,
            "shop_id": shop_id_str,
            "title": str(title).strip(),
            "price": price,
            "price_text": price_text,
            "commission_rate": comm_rate,
            "estimated_commission": est_comm,
            "sales_count": sales_count,
            "sales_text": sales_text,
            "rating": rating,
            "cover_image_url": cover_image_url,
            "product_url": product_url,
            "affiliate_link": raw_item.get("affiliate_link") or raw_item.get("short_link"),
            "raw_payload": raw_item,
        }

    def normalize_scraped_product(self, raw_payload: dict[str, Any]) -> dict[str, Any]:
        product_url = raw_payload.get("product_url") or raw_payload.get("resolved_url") or ""
        shop_id = raw_payload.get("shop_id")
        item_id = raw_payload.get("item_id")

        if not shop_id or not item_id:
            parsed_shop, parsed_item = self.parse_ids_from_url(product_url)
            shop_id = shop_id or parsed_shop
            item_id = item_id or parsed_item

        raw_gallery = raw_payload.get("gallery_images") or raw_payload.get("images") or []
        cleaned_gallery: list[str] = []
        seen = set()
        for img in raw_gallery:
            upgraded = self.upgrade_image_url(img)
            if upgraded and upgraded not in seen:
                seen.add(upgraded)
                cleaned_gallery.append(upgraded)

        price = self.parse_number(raw_payload.get("price"))
        price_text = raw_payload.get("price_text")
        if price is not None and not price_text:
            price_text = f"฿{price:,.2f}".rstrip("0").rstrip(".")

        return {
            "platform": self.platform_name,
            "item_id": str(item_id) if item_id else None,
            "shop_id": str(shop_id) if shop_id else None,
            "title": (raw_payload.get("title") or "").strip(),
            "price": price,
            "price_text": price_text,
            "description": (raw_payload.get("description") or "").strip(),
            "specs": raw_payload.get("specs") or {},
            "gallery_images": cleaned_gallery,
            "cover_image_url": cleaned_gallery[0] if cleaned_gallery else self.upgrade_image_url(raw_payload.get("cover_image_url")),
            "product_url": product_url,
            "affiliate_link": raw_payload.get("affiliate_link"),
            "affiliate_link_shopee": raw_payload.get("affiliate_link_shopee"),
            "affiliate_link_fb": raw_payload.get("affiliate_link_fb"),
            "sub_id_1": raw_payload.get("sub_id_1"),
            "offer_debug": raw_payload.get("offer_debug"),
        }
