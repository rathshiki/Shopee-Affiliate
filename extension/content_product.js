// Content script for https://shopee.co.th/* and https://s.shopee.co.th/*
(function () {
  if (window.__AVS_PRODUCT_CONTENT_INSTALLED__) return;
  window.__AVS_PRODUCT_CONTENT_INSTALLED__ = true;

  let latestPdpData = null;

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source === "AVS_PRODUCT_INTERCEPTOR" && event.data.type === "PDP_API_DATA" && event.data.pdp) {
      const incoming = event.data.pdp;
      latestPdpData = {
        ...(latestPdpData || {}),
        ...incoming,
        images: Array.from(new Set([...(latestPdpData?.images || []), ...(incoming.images || [])])),
        specs: { ...(latestPdpData?.specs || {}), ...(incoming.specs || {}) },
      };
    }
  });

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

  const NON_PRODUCT_IMG_RE =
    /(?:bank|ธนาคาร|kbank|kasikorn|scb|bbl|bangkok[_-]?bank|krungsri|krungthai|ktb|ttb|tmb|thanachart|uob|citi|gsb|baac|aeon|firstchoice|ktc|visa|mastercard|jcb|amex|unionpay|promptpay|spaylater|shopeepay|truemoney|payment|installment|ผ่อน|ชำระ|logistics|shipping|courier|flash|kerry|spx|jnt|ninjavan|dhl|thailandpost|guarantee|verified|mall[_-]?badge|preferred|footer|favicon|sprite|flag|avatar)/i;

  function isLikelyNonProductImage(url, imgEl) {
    const cleaned = (url || "").trim().toLowerCase();
    if (!cleaned) return true;
    // Shopee static UI/payment/bank assets live under deo.shopeemobile.com / pcmall-live-sg / /assets/
    if (
      cleaned.includes("deo.shopeemobile.com") ||
      cleaned.includes("pcmall-live-sg") ||
      cleaned.includes("/assets/") ||
      cleaned.endsWith(".gif")
    ) {
      return true;
    }
    if (NON_PRODUCT_IMG_RE.test(cleaned)) return true;

    if (imgEl) {
      const attrs = [
        imgEl.getAttribute("alt") || "",
        imgEl.getAttribute("title") || "",
        imgEl.className || "",
      ].join(" ");
      if (NON_PRODUCT_IMG_RE.test(attrs)) return true;

      if (
        imgEl.closest(
          'footer, header, nav, [class*="footer"], [class*="payment"], [class*="bank"], [class*="installment"], [class*="spaylater"], [class*="logistics"], [class*="shipping"], [class*="voucher"], [class*="coupon"], [class*="guarantee"], [class*="rating"], [class*="comment"], [class*="review"], [class*="recommend"], [class*="similar"], [class*="also-like"], [class*="shopee-item-card"], [class*="seller"], [class*="shop-page"]'
        )
      ) {
        return true;
      }

      if (imgEl.complete && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
        if (imgEl.naturalWidth < 160 || imgEl.naturalHeight < 160) return true;
        const natRatio = imgEl.naturalWidth / imgEl.naturalHeight;
        if (natRatio > 2.4 || natRatio < 0.4) return true;
      }

      const rect = imgEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        if (rect.width < 48 || rect.height < 48) return true;
        const rectRatio = rect.width / rect.height;
        if (rectRatio > 2.4 || rectRatio < 0.4) return true;
      }
    }
    return false;
  }

  function upgradeShopeeImage(url, imgEl) {
    if (!url || typeof url !== "string") return null;
    let cleaned = url.trim();
    if (!cleaned) return null;
    if (cleaned.startsWith("//")) cleaned = "https:" + cleaned;
    // Ignore tiny icons, SVGs, avatars, bank logos, or Shopee badge overlays
    if (cleaned.startsWith("data:") || cleaned.toLowerCase().includes(".svg")) return null;
    if (!/^https?:\/\//i.test(cleaned) && !cleaned.includes("/") && !cleaned.includes(" ") && cleaned.length >= 12) {
      cleaned = "https://down-th.img.susercontent.com/file/" + cleaned;
    }
    if (!cleaned.includes("susercontent") && !cleaned.includes("shopee")) return null;
    cleaned = cleaned.replace(/_tn(\.[a-zA-Z0-9]+)?$/, "$1");
    if (isLikelyNonProductImage(cleaned, imgEl)) return null;
    return cleaned;
  }

  function getImageCandidateSrc(img) {
    if (!img) return null;
    const direct = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src");
    if (direct && !direct.startsWith("data:")) return direct;
    const srcset = img.getAttribute("srcset");
    if (srcset) {
      const first = srcset.split(",")[0]?.trim().split(/\s+/)[0];
      if (first) return first;
    }
    const picture = img.closest("picture");
    if (picture) {
      const source = picture.querySelector("source[srcset]");
      if (source) {
        const s = (source.getAttribute("srcset") || "").split(",")[0]?.trim().split(/\s+/)[0];
        if (s) return s;
      }
    }
    return direct;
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

    // Gallery images: merge (1) PDP API JSON, (2) Gallery DOM selectors, (3) Broad susercontent DOM fallback, (4) JSON-LD + og:image
    const gallerySet = new Set();
    let apiCount = 0;
    let domCount = 0;
    let metaCount = 0;

    if (!latestPdpData) {
      try {
        const raw = document.documentElement?.dataset?.avsPdpJson;
        if (raw) latestPdpData = JSON.parse(raw);
      } catch (_) {}
    }

    if (latestPdpData && Array.isArray(latestPdpData.images)) {
      latestPdpData.images.forEach((raw) => {
        const upgraded = upgradeShopeeImage(raw);
        if (upgraded && !gallerySet.has(upgraded)) {
          gallerySet.add(upgraded);
          apiCount += 1;
        }
      });
    }

    let galleryImgs = document.querySelectorAll(
      '[class*="product-briefing"] [class*="airUhU"] img, [class*="product-briefing"] [class*="j7HL5Q"] img, [class*="product-briefing"] [class*="carousel"] img, [class*="product-briefing"] [class*="slick"] img, [class*="product-briefing"] [class*="gallery"] img, [class*="product-briefing"] picture img, [data-testid*="gallery"] img, [data-sqe*="gallery"] img'
    );
    if (!galleryImgs.length) {
      galleryImgs = document.querySelectorAll(
        '[class*="product-briefing"] img, [class*="page-product"] [class*="carousel"] img, [class*="carousel"] img'
      );
    }
    if (!galleryImgs.length) {
      // Semantic fallback when Shopee rotates hashed class names
      galleryImgs = document.querySelectorAll(
        'main img[src*="susercontent"], main img[data-src*="susercontent"], main picture img, [role="main"] img[src*="susercontent"], #main img[src*="susercontent"]'
      );
    }
    galleryImgs.forEach((img) => {
      const src = getImageCandidateSrc(img);
      const upgraded = upgradeShopeeImage(src, img);
      if (upgraded && !gallerySet.has(upgraded)) {
        gallerySet.add(upgraded);
        domCount += 1;
      }
    });

    // Also scan CSS background-image URLs in Shopee product thumbnail strips
    document.querySelectorAll('[class*="product-briefing"] [style*="background-image"], main [style*="background-image"]').forEach((el) => {
      if (
        el.closest(
          'footer, header, nav, [class*="payment"], [class*="bank"], [class*="installment"], [class*="logistics"], [class*="voucher"], [class*="badge"], [class*="recommend"], [class*="similar"]'
        )
      ) {
        return;
      }
      const bg = el.style.backgroundImage || "";
      const match = bg.match(/url\(["']?(.*?)["']?\)/);
      if (match && match[1]) {
        const upgraded = upgradeShopeeImage(match[1], el.querySelector("img"));
        if (upgraded && !gallerySet.has(upgraded)) {
          gallerySet.add(upgraded);
          domCount += 1;
        }
      }
    });

    if (ld && ld.image) {
      const ldImgs = Array.isArray(ld.image) ? ld.image : [ld.image];
      ldImgs.forEach((u) => {
        const upgraded = upgradeShopeeImage(u);
        if (upgraded && !gallerySet.has(upgraded)) {
          gallerySet.add(upgraded);
          metaCount += 1;
        }
      });
    }

    const ogImg = document.querySelector('meta[property="og:image"], meta[name="og:image"]');
    if (ogImg) {
      const upgraded = upgradeShopeeImage(ogImg.getAttribute("content"));
      if (upgraded && !gallerySet.has(upgraded)) {
        gallerySet.add(upgraded);
        metaCount += 1;
      }
    }

    // Description & Specs (prefer clean PDP API data when available)
    const specs = { ...(latestPdpData?.specs || {}) };
    const specRows = document.querySelectorAll('[class*="product-detail"] [class*="dR8k32"], [class*="kIo6pj"]');
    specRows.forEach((row) => {
      const label = row.querySelector("label, [class*='oL4L0a']");
      const val = row.querySelector("div, a, span");
      if (label && val && label !== val) {
        const k = label.innerText.trim();
        const v = val.innerText.trim();
        if (k && v && k !== v && !specs[k]) specs[k] = v;
      }
    });

    const descEl = document.querySelector(
      '[class*="product-detail"] [class*="e8lZp3"], [class*="f7AU53"], [class*="product-description"]'
    );
    const description =
      (latestPdpData && latestPdpData.description) ||
      (descEl && descEl.innerText.trim()) ||
      (ld && ld.description) ||
      "";

    return {
      captcha_required: false,
      shop_id: shopId || latestPdpData?.shop_id || null,
      item_id: itemId || latestPdpData?.item_id || null,
      title: title || latestPdpData?.title || "",
      price,
      price_text: priceText,
      description,
      specs,
      gallery_images: Array.from(gallerySet),
      product_url: url,
      scrape_debug: { apiCount, domCount, metaCount },
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "SCRAPE_PRODUCT_PAGE") {
      if (msg.triggerScroll) {
        try {
          window.scrollBy(0, 260);
          window.scrollTo(0, 0);
        } catch (_) {}
      }
      sendResponse(extractProductDetails());
    }
  });
})();
