// Runs in MAIN world on affiliate.shopee.co.th/offer/product_offer*
// Intercepts XHR and fetch JSON responses containing Shopee Affiliate product offer lists.
(function () {
  if (window.__AVS_INTERCEPTOR_INSTALLED__) return;
  window.__AVS_INTERCEPTOR_INSTALLED__ = true;

  function extractOfferItemsFromPayload(json) {
    if (!json || typeof json !== "object") return [];
    const results = [];

    function walk(node, depth) {
      if (!node || typeof node !== "object" || depth > 7) return;
      if (Array.isArray(node)) {
        // Check if elements look like Shopee product offer items
        const hasOfferItem = node.some(
          (el) =>
            el &&
            typeof el === "object" &&
            (el.item_id || el.itemid || (el.item_basic && el.item_basic.itemid)) &&
            (el.item_name || el.title || el.productName || (el.item_basic && el.item_basic.name) || el.commission_rate || el.commissionRate)
        );
        if (hasOfferItem) {
          for (const el of node) {
            if (el && typeof el === "object") results.push(el);
          }
          return;
        }
        for (const el of node) walk(el, depth + 1);
      } else {
        for (const key of Object.keys(node)) {
          walk(node[key], depth + 1);
        }
      }
    }

    walk(json, 0);
    return results;
  }

  function emitItems(items, sourceUrl) {
    if (!items || items.length === 0) return;
    window.postMessage(
      {
        source: "AVS_PAGE_INTERCEPTOR",
        type: "OFFER_API_ITEMS",
        sourceUrl,
        items,
      },
      "*"
    );
  }

  // Intercept fetch
  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await origFetch.apply(this, args);
    try {
      const reqUrl = typeof args[0] === "string" ? args[0] : (args[0] && args[0].url) || "";
      if (reqUrl.includes("api") || reqUrl.includes("offer") || reqUrl.includes("product") || reqUrl.includes("graphql")) {
        const clone = response.clone();
        clone
          .json()
          .then((data) => {
            const items = extractOfferItemsFromPayload(data);
            emitItems(items, reqUrl);
          })
          .catch(() => {});
      }
    } catch (_) {}
    return response;
  };

  // Intercept XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__avsUrl = url;
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function () {
    this.addEventListener("load", function () {
      try {
        const url = this.__avsUrl || "";
        if (
          this.responseType === "" ||
          this.responseType === "text" ||
          this.responseType === "json"
        ) {
          const data =
            this.responseType === "json"
              ? this.response
              : JSON.parse(this.responseText);
          const items = extractOfferItemsFromPayload(data);
          emitItems(items, url);
        }
      } catch (_) {}
    });
    return origSend.apply(this, arguments);
  };
})();
