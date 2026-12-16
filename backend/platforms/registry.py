from backend.platforms.base import PlatformAdapter
from backend.platforms.shopee import ShopeeAdapter

_ADAPTERS: dict[str, PlatformAdapter] = {
    "shopee": ShopeeAdapter(),
}


def get_adapter(platform: str = "shopee") -> PlatformAdapter:
    key = (platform or "shopee").lower()
    if key not in _ADAPTERS:
        raise ValueError(f"Unsupported platform adapter: {platform}")
    return _ADAPTERS[key]


def list_supported_platforms() -> list[str]:
    return list(_ADAPTERS.keys())
