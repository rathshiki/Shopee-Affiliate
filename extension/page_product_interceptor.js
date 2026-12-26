// Runs in MAIN world on https://shopee.co.th/* and https://s.shopee.co.th/*
// Intercepts Shopee PDP API JSON (/api/v4/pdp/get_pc, /api/v4/item/get, etc.)
// so gallery images, specs, and description are captured cleanly regardless of CSS class changes.
(function () {
  if (window.__AVS_PRODUCT_INTERCEPTOR_INSTALLED__) return;
  window.__AVS_PRODUCT_INTERCEPTOR_INSTALLED__ = true;

  function extractPdpFromJson(json) {
    if (!json || typeof json !== "object") return null;
    const root = json.data && typeof json.data === "object" ? json.data : json;

    const item =
      (root.item && typeof root.item === "object" ? root.item : null) ||
      (root.pdp && root.pdp.item && typeof root.pdp.item === "object" ? root.pdp.item : null) ||
      (root.itemid || root.item_id ? root : null);

    const images = [];
    const seen = new Set();
    const pushImg = (v) => {
      if (!v || typeof v !== "string") return;
      const s = v.trim();
      if (!s || seen.has(s)) return;
      seen.add(s);
      images.push(s);
    };

    if (item && Array.isArray(item.images)) {
      item.images.forEach(pushImg);
    }
    if (root.product_images && Array.isArray(root.product_images.images)) {
      root.product_images.images.forEach(pushImg);
    }
    if (item && Array.isArray(item.models)) {
      item.models.forEach((m) => {
        if (m && m.image) pushImg(m.image);
      });
    }
    if (item && Array.isArray(item.tier_variations)) {
      item.tier_variations.forEach((tv) => {
        if (tv && Array.isArray(tv.images)) tv.images.forEach(pushImg);
      });
    }
    if (item && item.image) pushImg(item.image);

    const title =
      (item && (item.title || item.name)) ||
      (root.product_info && root.product_info.title) ||
      null;

    const description =
      (item && item.description) ||
      (root.product_detail && root.product_detail.description) ||
      null;

    const specs = {};
    const rawAttrs =
      (item && item.attributes) ||
      (root.product_attributes && root.product_attributes.attrs) ||
      (root.product_detail && root.product_detail.attributes) ||
      [];
    if (Array.isArray(rawAttrs)) {
      rawAttrs.forEach((attr) => {
        if (attr && attr.name && attr.value) {
          specs[String(attr.name).trim()] = String(attr.value).trim();
        }
      });
    }

    const shopId = (item && (item.shopid || item.shop_id)) || root.shopid || root.shop_id || null;
    const itemId = (item && (item.itemid || item.item_id)) || root.itemid || root.item_id || null;

    if (images.length === 0 && !description && !title) return null;

    return {
      shop_id: shopId ? String(shopId) : null,
      item_id: itemId ? String(itemId) : null,
      title: title ? String(title).trim() : null,
      description: description ? String(description).trim() : null,
      specs,
      images,
    };
  }

  function emitPdp(pdp, sourceUrl) {
    if (!pdp) return;
    window.__AVS_LAST_PDP_DATA__ = {
      ...(window.__AVS_LAST_PDP_DATA__ || {}),
      ...pdp,
      images: Array.from(
        new Set([...(window.__AVS_LAST_PDP_DATA__?.images || []), ...(pdp.images || [])])
      ),
      specs: { ...(window.__AVS_LAST_PDP_DATA__?.specs || {}), ...(pdp.specs || {}) },
    };
    try {
      if (document.documentElement) {
        document.documentElement.dataset.avsPdpJson = JSON.stringify(window.__AVS_LAST_PDP_DATA__);
      }
    } catch (_) {}
    window.postMessage(
      {
        source: "AVS_PRODUCT_INTERCEPTOR",
        type: "PDP_API_DATA",
        sourceUrl,
        pdp: window.__AVS_LAST_PDP_DATA__,
      },
      "*"
    );
  }

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await origFetch.apply(this, args);
    try {
      const reqUrl = typeof args[0] === "string" ? args[0] : (args[0] && args[0].url) || "";
      if (/\/api\/v[24]\/(?:pdp|item)|get_pc|get_rw|item\/get/i.test(reqUrl)) {
        response
          .clone()
          .json()
          .then((data) => emitPdp(extractPdpFromJson(data), reqUrl))
          .catch(() => {});
      }
    } catch (_) {}
    return response;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (_method, url) {
    this.__avsProductUrl = typeof url === "string" ? url : "";
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function () {
    this.addEventListener("load", function () {
      try {
        const url = this.__avsProductUrl || "";
        if (!/\/api\/v[24]\/(?:pdp|item)|get_pc|get_rw|item\/get/i.test(url)) return;
        if (this.responseType === "" || this.responseType === "text" || this.responseType === "json") {
          const data = this.responseType === "json" ? this.response : JSON.parse(this.responseText);
          emitPdp(extractPdpFromJson(data), url);
        }
      } catch (_) {}
    });
    return origSend.apply(this, arguments);
  };
})();
