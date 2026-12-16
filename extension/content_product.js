// Content script for https://shopee.co.th/* and https://s.shopee.co.th/*
(function () {
  if (window.__AVS_PRODUCT_CONTENT_INSTALLED__) return;
  window.__AVS_PRODUCT_CONTENT_INSTALLED__ = true;

  function detectCaptchaOrGate() {
    const href = window.location.href.toLowerCase();
    const bodyText = (document.body && document.body.innerText) || "";
    const hasCaptchaUrl =
      href.includes("/verify/captcha") ||
      href.includes("/verify/traffic") ||
      href.includes("captcha");
    const hasCaptchaDom = Boolean(
      document.querySelector('[class*="captcha"], #captcha, iframe[src*="captcha"], [class*="verify-slider"]')
    );
    const hasCaptchaText =
      /ยืนยันตัวตน|verify you are human|slide to complete|puzzle verification|traffic error/i.test(
        bodyText
      );
    const isLoginGate = href.includes("/buyer/login") && !href.includes("/product/");

    return {
      blocked: hasCaptchaUrl || hasCaptchaDom || hasCaptchaText || isLoginGate,
      reason: isLoginGate
        ? "Shopee requested login in this Chrome session."
        : hasCaptchaUrl || hasCaptchaDom || hasCaptchaText
        ? "Shopee triggered a CAPTCHA / verification challenge."
        : null,
    };
  }

  function upgradeShopeeImage(url) {
    if (!url || typeof url !== "string") return null;
    let cleaned = url.trim();
    if (!cleaned) return null;
    if (cleaned.startsWith("//")) cleaned = "https:" + cleaned;
    // Ignore tiny icons, SVGs, avatars, or Shopee badge overlays
    if (cleaned.startsWith("data:") || cleaned.endsWith(".svg")) return null;
    if (!cleaned.includes("susercontent") && !cleaned.includes("shopee")) return null;
    cleaned = cleaned.replace(/_tn(\.[a-zA-Z0-9]+)?$/, "$1");
    return cleaned;
  }

  function extractFromJsonLd() {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const s of scripts) {
      try {
        const data = JSON.parse(s.textContent);
        const items = Array.isArray(data) ? data : [data];
        for (const item of items) {
          if (item && (item["@type"] === "Product" || item.name)) {
            return item;
          }
        }
      } catch (_) {}
    }
    return null;
  }

  function extractProductDetails() {
    const gate = detectCaptchaOrGate();
    if (gate.blocked) {
      return {
        captcha_required: true,
        captcha_url: window.location.href,
        error_message: gate.reason,
      };
    }

    const url = window.location.href;
    let shopId = null;
    let itemId = null;

    const m1 = url.match(/\/product\/(\d+)\/(\d+)/);
    const m2 = url.match(/-i\.(\d+)\.(\d+)/);
    if (m1) {
      shopId = m1[1];
      itemId = m1[2];
    } else if (m2) {
      shopId = m2[1];
      itemId = m2[2];
    }

    const ld = extractFromJsonLd();

    // Title
    const titleEl =
      document.querySelector("h1") ||
      document.querySelector('[class*="product-briefing"] [class*="attM6y"], [class*="VCNVHn"], [data-sqe="name"]');
    let title =
      (titleEl && titleEl.innerText.trim()) ||
      (ld && ld.name) ||
      document.title.replace(/\s*\|\s*Shopee.*$/i, "").trim();

    // Price
    const priceEl = document.querySelector(
      '[class*="pqTWkA"], [class*="IZPeQz"], [class*="G27FPf"], [data-testid="product-price"]'
    );
    let priceText = priceEl ? priceEl.innerText.trim() : null;
    let price = null;
    if (!priceText && ld && ld.offers) {
      const offer = Array.isArray(ld.offers) ? ld.offers[0] : ld.offers;
      if (offer && offer.price) {
        price = parseFloat(offer.price);
        priceText = `฿${price}`;
      }
    }
    if (priceText && price === null) {
      const pm = priceText.replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
      if (pm) price = parseFloat(pm[1]);
    }

    // Gallery images (collect from product gallery carousel + JSON-LD)
    const gallerySet = new Set();
    const galleryImgs = document.querySelectorAll(
      '[class*="product-briefing"] img, [class*="airUhU"] img, [class*="j7HL5Q"] img, [class*="flex-column"] img, [class*="carousel"] img, picture img'
    );
    galleryImgs.forEach((img) => {
      const rect = img.getBoundingClientRect();
      // Skip tiny badge/icon images (< 40px) unless hidden thumbnail
      if (rect.width > 0 && rect.width < 36 && rect.height > 0 && rect.height < 36) return;
      const src = img.getAttribute("src") || img.getAttribute("data-src");
      const upgraded = upgradeShopeeImage(src);
      if (upgraded) gallerySet.add(upgraded);
    });

    // Also scan CSS background-image URLs in Shopee product thumbnail strips
    document.querySelectorAll('[class*="product-briefing"] [style*="background-image"]').forEach((el) => {
      const bg = el.style.backgroundImage || "";
      const match = bg.match(/url\(["']?(.*?)["']?\)/);
      if (match && match[1]) {
        const upgraded = upgradeShopeeImage(match[1]);
        if (upgraded) gallerySet.add(upgraded);
      }
    });

    if (ld && ld.image) {
      const ldImgs = Array.isArray(ld.image) ? ld.image : [ld.image];
      ldImgs.forEach((u) => {
        const upgraded = upgradeShopeeImage(u);
        if (upgraded) gallerySet.add(upgraded);
      });
    }

    // Description & Specs
    const specs = {};
    const specRows = document.querySelectorAll('[class*="product-detail"] [class*="dR8k32"], [class*="kIo6pj"]');
    specRows.forEach((row) => {
      const label = row.querySelector("label, [class*='oL4L0a']");
      const val = row.querySelector("div, a, span");
      if (label && val && label !== val) {
        const k = label.innerText.trim();
        const v = val.innerText.trim();
        if (k && v && k !== v) specs[k] = v;
      }
    });

    const descEl = document.querySelector(
      '[class*="product-detail"] [class*="e8lZp3"], [class*="f7AU53"], [class*="product-description"]'
    );
    const description =
      (descEl && descEl.innerText.trim()) ||
      (ld && ld.description) ||
      "";

    return {
      captcha_required: false,
      shop_id: shopId,
      item_id: itemId,
      title,
      price,
      price_text: priceText,
      description,
      specs,
      gallery_images: Array.from(gallerySet),
      product_url: url,
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "SCRAPE_PRODUCT_PAGE") {
      sendResponse(extractProductDetails());
    }
  });
})();
