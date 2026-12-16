// Content script (ISOLATED world) for https://affiliate.shopee.co.th/offer/product_offer*
(function () {
  if (window.__AVS_OFFER_CONTENT_INSTALLED__) return;
  window.__AVS_OFFER_CONTENT_INSTALLED__ = true;

  const interceptedMap = new Map();

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source === "AVS_PAGE_INTERCEPTOR" && event.data.type === "OFFER_API_ITEMS") {
      const items = event.data.items || [];
      for (const item of items) {
        const id =
          item.item_id ||
          item.itemid ||
          (item.item_basic && item.item_basic.itemid) ||
          (item.batch_item_for_item_card_full && item.batch_item_for_item_card_full.itemid);
        if (id) {
          interceptedMap.set(String(id), item);
        }
      }
      updateFloatingCount();
    }
  });

  function parseOfferCardsFromDOM() {
    const cards = [];
    const seenIds = new Set();

    // Candidate card selectors across Shopee Affiliate Offer UI versions
    const candidateNodes = document.querySelectorAll(
      '[class*="product-offer-item"], [class*="offer-item"], [class*="ProductCard"], [class*="item-card"], [data-testid*="product"], a[href*="/offer/product_offer/"]'
    );

    const cardContainers = new Set();
    candidateNodes.forEach((node) => {
      const container =
        node.closest('[class*="card"], [class*="item"], li, tr, [role="listitem"]') || node;
      cardContainers.add(container);
    });

    cardContainers.forEach((el) => {
      const linkEl =
        el.querySelector('a[href*="/offer/product_offer/"]') ||
        (el.tagName === "A" ? el : null) ||
        el.querySelector('a[href*="shopee.co.th"]');
      const href = linkEl ? linkEl.getAttribute("href") || "" : "";

      let itemId = null;
      let shopId = null;
      const offerMatch = href.match(/\/offer\/product_offer\/(\d+)/);
      if (offerMatch) itemId = offerMatch[1];

      const prodMatch = href.match(/\/product\/(\d+)\/(\d+)/) || href.match(/-i\.(\d+)\.(\d+)/);
      if (prodMatch) {
        shopId = prodMatch[1];
        itemId = prodMatch[2];
      }

      if (!itemId) {
        const dataId = el.getAttribute("data-item-id") || el.getAttribute("data-itemid");
        if (dataId) itemId = dataId;
      }
      if (!itemId || seenIds.has(itemId)) return;
      seenIds.add(itemId);

      // Extract image
      const imgEl = el.querySelector("img");
      let coverUrl = imgEl ? imgEl.getAttribute("src") || imgEl.getAttribute("data-src") || "" : "";
      if (coverUrl) {
        coverUrl = coverUrl.replace(/_tn(\.[a-zA-Z0-9]+)?$/, "$1");
      }

      // Extract text lines to parse title, price, commission rate, est commission, sales
      const text = (el.innerText || "").trim();
      const lines = text
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);

      const titleEl = el.querySelector('[class*="name"], [class*="title"], h3, h4');
      const title =
        (titleEl && titleEl.innerText.trim()) ||
        lines.find((l) => l.length > 8 && !l.startsWith("฿") && !l.includes("%")) ||
        `Shopee Item ${itemId}`;

      const priceMatch = text.match(/฿\s*([\d,]+(?:\.\d+)?)/);
      const rateMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
      const commMatch = text.match(/(?:ค่าคอม|คอมมิชชั่น|Commission|Est\.?)[^\d฿]*฿?\s*([\d,]+(?:\.\d+)?)/i);
      const salesMatch = text.match(/(?:ขายแล้ว|Sold|ยอดขาย)\s*([\d.,]+\s*(?:พัน|หมื่น|แสน|ล้าน|[kKmM])?\+?)/i);

      const fullUrl = href.startsWith("http")
        ? href
        : href
        ? `https://affiliate.shopee.co.th${href.startsWith("/") ? "" : "/"}${href}`
        : `https://affiliate.shopee.co.th/offer/product_offer/${itemId}`;

      cards.push({
        item_id: itemId,
        shop_id: shopId,
        title,
        price_text: priceMatch ? `฿${priceMatch[1]}` : null,
        price: priceMatch ? parseFloat(priceMatch[1].replace(/,/g, "")) : null,
        commission_rate: rateMatch ? parseFloat(rateMatch[1]) : null,
        estimated_commission: commMatch ? parseFloat(commMatch[1].replace(/,/g, "")) : null,
        sales_text: salesMatch ? salesMatch[1] : null,
        cover_image_url: coverUrl || null,
        product_url: fullUrl,
      });
    });

    return cards;
  }

  function collectAllOfferItems() {
    const domItems = parseOfferCardsFromDOM();
    const merged = new Map();

    // Start with API intercepted items (richest metadata)
    for (const [id, item] of interceptedMap.entries()) {
      merged.set(id, item);
    }

    // Merge or add DOM items
    for (const domItem of domItems) {
      const existing = merged.get(domItem.item_id);
      if (!existing) {
        merged.set(domItem.item_id, domItem);
      } else {
        merged.set(domItem.item_id, {
          ...existing,
          title: existing.title || existing.item_name || domItem.title,
          cover_image_url: existing.cover_image_url || domItem.cover_image_url,
          product_url: existing.product_url || domItem.product_url,
        });
      }
    }

    return Array.from(merged.values());
  }

  async function ingestCurrentPageItems(btnEl, statusEl) {
    const items = collectAllOfferItems();
    if (items.length === 0) {
      if (statusEl) statusEl.textContent = "ไม่พบสินค้าในหน้านี้ — ลองเลื่อนหน้าเว็บลงก่อนแล้วกดอีกครั้ง";
      return { ok: false, count: 0 };
    }

    if (btnEl) btnEl.disabled = true;
    if (statusEl) statusEl.textContent = `กำลังส่งสินค้า ${items.length} รายการเข้าแอป...`;

    try {
      const resp = await chrome.runtime.sendMessage({
        type: "INGEST_OFFER_PRODUCTS",
        sourceUrl: window.location.href,
        items,
      });

      if (resp && resp.ok) {
        if (statusEl) {
          statusEl.textContent = `ส่งสำเร็จ ${resp.total} รายการ (ใหม่ ${resp.inserted}, อัปเดต ${resp.updated})`;
        }
        return { ok: true, count: resp.total };
      } else {
        if (statusEl) statusEl.textContent = `ส่งไม่สำเร็จ: ${(resp && resp.error) || "ตรวจสอบว่า Backend เปิดอยู่"}`;
        return { ok: false, error: resp && resp.error };
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = `Error: ${err.message}`;
      return { ok: false, error: err.message };
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  }

  // Floating Studio Control Panel on Shopee Affiliate Offer page
  let floatingCountEl = null;

  function updateFloatingCount() {
    if (!floatingCountEl) return;
    const total = collectAllOfferItems().length;
    floatingCountEl.textContent = `พบสินค้าพร้อมดึง: ${total} รายการ`;
  }

  function injectFloatingPanel() {
    if (document.getElementById("avs-floating-panel")) return;
    const panel = document.createElement("div");
    panel.id = "avs-floating-panel";
    panel.style.cssText = [
      "position: fixed",
      "bottom: 20px",
      "right: 20px",
      "z-index: 2147483647",
      "background: #0f172a",
      "color: #f8fafc",
      "border: 1px solid #334155",
      "border-radius: 14px",
      "padding: 14px 16px",
      "width: 280px",
      "box-shadow: 0 18px 40px rgba(0,0,0,0.45)",
      "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      "font-size: 13px",
    ].join(";");

    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
        <div style="display:flex;align-items:center;gap:8px;font-weight:700;color:#fb923c;">
          <span style="width:9px;height:9px;border-radius:999px;background:#22c55e;display:inline-block;"></span>
          Affiliate Video Studio
        </div>
        <button id="avs-minimize-btn" title="ซ่อน/แสดง" style="background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:14px;">—</button>
      </div>
      <div id="avs-panel-body">
        <div id="avs-count-label" style="color:#cbd5e1;margin-bottom:10px;font-size:12px;">พบสินค้าพร้อมดึง: 0 รายการ</div>
        <button id="avs-fetch-btn" style="width:100%;background:linear-gradient(135deg,#f97316,#ea580c);color:#fff;border:none;border-radius:10px;padding:10px 12px;font-weight:600;cursor:pointer;font-size:13px;">
          Fetch สินค้าหน้านี้เข้าแอป
        </button>
        <div id="avs-status-text" style="margin-top:8px;color:#94a3b8;font-size:11px;line-height:1.4;"></div>
      </div>
    `;

    document.body.appendChild(panel);
    floatingCountEl = document.getElementById("avs-count-label");
    const fetchBtn = document.getElementById("avs-fetch-btn");
    const statusText = document.getElementById("avs-status-text");
    const minBtn = document.getElementById("avs-minimize-btn");
    const bodyEl = document.getElementById("avs-panel-body");

    minBtn.addEventListener("click", () => {
      bodyEl.style.display = bodyEl.style.display === "none" ? "block" : "none";
    });

    fetchBtn.addEventListener("click", () => ingestCurrentPageItems(fetchBtn, statusText));

    updateFloatingCount();
    setInterval(updateFloatingCount, 2000);
  }

  // Listen to commands from popup or background worker
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "TRIGGER_OFFER_FETCH") {
      const btn = document.getElementById("avs-fetch-btn");
      const status = document.getElementById("avs-status-text");
      ingestCurrentPageItems(btn, status).then(sendResponse);
      return true;
    }

    if (msg && msg.type === "EXTRACT_AFFILIATE_OFFER_DETAIL") {
      // Attempt to extract personal affiliate shortlink or product URL from /offer/product_offer/<item_id>
      (async () => {
        try {
          const findShortlink = () => {
            const text = document.body ? document.body.innerText : "";
            const m = text.match(/https:\/\/s\.shopee\.co\.th\/[A-Za-z0-9_-]+/);
            if (m) return m[0];
            const inputs = Array.from(document.querySelectorAll("input, textarea"));
            for (const inp of inputs) {
              if (inp.value && inp.value.includes("s.shopee.co.th")) return inp.value.trim();
            }
            return null;
          };

          let shortlink = findShortlink();
          if (!shortlink) {
            // Try clicking "Get Link" / "รับลิงก์" button if present on offer detail page
            const buttons = Array.from(document.querySelectorAll("button"));
            const getLinkBtn = buttons.find((b) =>
              /รับลิงก์|Get\s*Link|คัดลอกลิงก์|Copy\s*Link/i.test(b.innerText || "")
            );
            if (getLinkBtn) {
              getLinkBtn.click();
              await new Promise((r) => setTimeout(r, 1500));
              shortlink = findShortlink();
            }
          }

          const shopLinkEl = document.querySelector('a[href*="shopee.co.th/product/"], a[href*="-i."]');
          sendResponse({
            ok: true,
            affiliate_link: shortlink,
            product_url: shopLinkEl ? shopLinkEl.href : null,
          });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
      })();
      return true;
    }
  });

  if (document.body) {
    injectFloatingPanel();
  } else {
    document.addEventListener("DOMContentLoaded", injectFloatingPanel);
  }
})();
