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
      // Automate Shopee "ลิงก์ข้อเสนอสินค้า" modal -> ขั้นกว่า -> generate 2 short links (Sub_id 2 = Shopee & FB)
      (async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const SHORTLINK_RE = /https:\/\/(?:s\.shopee\.co\.th|shp\.ee)\/[A-Za-z0-9_-]+/;
        const stepLog = [];

        const isVisible = (el) => {
          if (!el) return false;
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden") {
            return false;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const waitForCondition = async (fn, timeoutMs = 8000, intervalMs = 250) => {
          const started = Date.now();
          while (Date.now() - started < timeoutMs) {
            const res = fn();
            if (res) return res;
            await sleep(intervalMs);
          }
          return null;
        };

        const setReactInputValue = (el, value) => {
          if (!el) return;
          el.focus();
          const proto =
            el.tagName === "TEXTAREA"
              ? window.HTMLTextAreaElement.prototype
              : window.HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, "value");
          if (desc && desc.set) {
            desc.set.call(el, value);
          } else {
            el.value = value;
          }
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          el.dispatchEvent(new Event("blur", { bubbles: true }));
        };

        const findOfferModal = () => {
          const dialogs = Array.from(
            document.querySelectorAll('[role="dialog"], .ant-modal, .ant-modal-content, .shopee-modal')
          ).filter((el) => !el.closest("#avs-floating-panel") && isVisible(el));

          for (const dlg of dialogs) {
            const txt = dlg.innerText || "";
            if (
              txt.includes("ลิงก์ข้อเสนอสินค้า") ||
              txt.includes("ลิ้งก์ข้อเสนอสินค้า") ||
              txt.includes("กรุณาคัดลอกลิงก์สั้น") ||
              txt.includes("กรุณาคัดลอกลิ้งก์สั้น") ||
              (txt.includes("Sub_id") && (txt.includes("เพิ่มการเชื่อมโยง") || txt.includes("มาตรฐาน")))
            ) {
              return dlg;
            }
          }

          // Fallback: locate via heading text
          const nodes = Array.from(document.querySelectorAll("div, section")).filter(
            (el) => !el.closest("#avs-floating-panel") && isVisible(el)
          );
          let best = null;
          for (const el of nodes) {
            const txt = el.innerText || "";
            if (
              (txt.includes("ลิงก์ข้อเสนอสินค้า") || txt.includes("ลิ้งก์ข้อเสนอสินค้า")) &&
              (txt.includes("Sub_id") || txt.includes("เพิ่มการเชื่อมโยง"))
            ) {
              if (!best || (el.innerText.length <= best.innerText.length && el.querySelectorAll("input").length >= 1)) {
                best = el;
              }
            }
          }
          return best;
        };

        const collectVisibleButtons = () => {
          return Array.from(
            document.querySelectorAll('button, a, [role="button"], [class*="btn"], [class*="button"]')
          )
            .filter((el) => !el.closest("#avs-floating-panel") && isVisible(el))
            .map((el) => ({
              el,
              tag: el.tagName,
              text: (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim(),
            }))
            .filter((item) => item.text.length > 0 && item.text.length <= 60);
        };

        const findGetLinkButton = () => {
          const items = collectVisibleButtons();
          const preferred =
            items.find((i) =>
              /^(?:เอา|รับ)\s*(?:ลิงก์|ลิ้งก์)(?:เลย|สินค้า|ข้อเสนอ)?$|^Get\s*Link$/i.test(i.text)
            ) ||
            items.find((i) =>
              /(?:เอา|รับ|สร้าง)\s*(?:ลิงก์|ลิ้งก์)|Get\s*Link|แชร์รับ|แชร์เลย|คัดลอก\s*(?:ลิงก์|ลิ้งก์)|Copy\s*Link/i.test(
                i.text
              )
            );
          if (preferred) {
            return preferred.el.closest('button, a, [role="button"]') || preferred.el;
          }
          return null;
        };

        const findSubIdInput = (modal, index) => {
          const labelRe = new RegExp(`Sub_?id\\s*${index}\\b`, "i");
          const candidates = Array.from(modal.querySelectorAll("label, span, div, p")).filter(
            (el) => {
              const t = (el.innerText || "").trim();
              return t.length <= 40 && labelRe.test(t);
            }
          );
          for (const lbl of candidates) {
            let parent = lbl.parentElement;
            for (let depth = 0; depth < 4 && parent && parent !== modal; depth++) {
              const inputs = Array.from(
                parent.querySelectorAll('input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"])')
              ).filter(isVisible);
              if (inputs.length === 1) {
                return inputs[0];
              }
              parent = parent.parentElement;
            }
          }

          const allInputs = Array.from(
            modal.querySelectorAll('input:not([type="radio"]):not([type="checkbox"]):not([type="hidden"])')
          ).filter(isVisible);

          if (index === 1) {
            const byPlaceholder = allInputs.find((inp) => /SportShoes/i.test(inp.placeholder || ""));
            if (byPlaceholder) return byPlaceholder;
          }
          const byAttr = allInputs.find((inp) =>
            new RegExp(`sub_?id_?${index}|subId${index}`, "i").test(
              `${inp.id || ""} ${inp.name || ""} ${inp.getAttribute("aria-label") || ""}`
            )
          );
          if (byAttr) return byAttr;

          return allInputs[index - 1] || null;
        };

        const readModalShortlink = (modal) => {
          if (!modal) return null;
          const fields = Array.from(modal.querySelectorAll("textarea, input"));
          for (const f of fields) {
            const val = (f.value || "").trim();
            const m = val.match(SHORTLINK_RE);
            if (m) return m[0];
          }
          const txtMatch = (modal.innerText || "").match(SHORTLINK_RE);
          return txtMatch ? txtMatch[0] : null;
        };

        const findGenerateLinkButton = (modal) => {
          const btns = Array.from(modal.querySelectorAll('button, [role="button"]')).filter(isVisible);
          return (
            btns.find((b) => /เพิ่มการเชื่อมโยง|Add\s*Tracking|Generate|Confirm/i.test((b.innerText || "").trim())) ||
            btns.find((b) => {
              const t = (b.innerText || "").trim();
              return t.length > 0 && !/คัดลอก|Copy|ยกเลิก|Cancel|ปิด|Close|×/i.test(t);
            }) ||
            null
          );
        };

        const selectAdvancedMode = async (modal) => {
          const radioEls = Array.from(
            modal.querySelectorAll('label, [role="radio"], .ant-radio-wrapper, span, div')
          ).filter((el) => {
            if (!isVisible(el)) return false;
            const t = (el.innerText || "").trim();
            return t.length <= 30 && /^(ขั้นกว่า|Advanced)$/i.test(t);
          });

          const targets =
            radioEls.length > 0
              ? radioEls
              : Array.from(modal.querySelectorAll('label, [role="radio"], .ant-radio-wrapper')).filter(
                  (el) => isVisible(el) && /ขั้นกว่า|Advanced/i.test(el.innerText || "")
                );

          stepLog.push(`adv_targets:${targets.length}`);
          const clickedContainers = new Set();
          for (const target of targets) {
            const clickable = target.closest('label, [role="radio"], .ant-radio-wrapper') || target;
            if (clickedContainers.has(clickable)) continue;
            clickedContainers.add(clickable);
            clickable.click();
            const radioInput =
              clickable.querySelector('input[type="radio"]') ||
              target.querySelector('input[type="radio"]');
            if (radioInput && !radioInput.checked) {
              radioInput.click();
            }
          }

          return await waitForCondition(() => findSubIdInput(modal, 1) && findSubIdInput(modal, 2), 4500, 200);
        };

        const generateLinkWithSubIds = async (modal, subId1, subId2, previousLink) => {
          const sub1Input = findSubIdInput(modal, 1);
          const sub2Input = findSubIdInput(modal, 2);
          if (!sub1Input || !sub2Input) {
            stepLog.push(`missing_inputs:${subId2}`);
            return null;
          }

          setReactInputValue(sub1Input, subId1);
          await sleep(120);
          setReactInputValue(sub2Input, subId2);
          await sleep(180);

          const genBtn = findGenerateLinkButton(modal);
          if (!genBtn) {
            stepLog.push(`missing_gen_btn:${subId2}`);
            return null;
          }
          genBtn.click();

          const started = Date.now();
          let retriedClick = false;
          while (Date.now() - started < 8500) {
            await sleep(300);
            const link = readModalShortlink(modal);
            if (link && (!previousLink || link !== previousLink)) {
              stepLog.push(`ok:${subId2}`);
              return link;
            }
            if (!retriedClick && Date.now() - started > 3800) {
              retriedClick = true;
              const freshSub1 = findSubIdInput(modal, 1);
              const freshSub2 = findSubIdInput(modal, 2);
              if (freshSub1) setReactInputValue(freshSub1, subId1);
              if (freshSub2) setReactInputValue(freshSub2, subId2);
              await sleep(120);
              const freshBtn = findGenerateLinkButton(modal);
              if (freshBtn) freshBtn.click();
            }
          }
          stepLog.push(`timeout:${subId2}`);
          return null;
        };

        try {
          const href = window.location.href || "";
          if (href.includes("/login") || href.includes("/verify") || href.includes("captcha")) {
            sendResponse({
              ok: false,
              captcha_required: true,
              captcha_url: href,
              error_message: "Shopee Affiliate ต้องการการล็อกอินหรือยืนยัน CAPTCHA",
            });
            return;
          }

          const cleanSubId1 =
            String(msg.sub_id_1 || "ShopeeProduct")
              .replace(/[^a-zA-Z0-9]/g, "")
              .slice(0, 40) || "ShopeeProduct";

          let modal = findOfferModal();
          if (!modal) {
            const matchOrBtn = await waitForCondition(() => findOfferModal() || findGetLinkButton(), 10000, 300);
            modal = findOfferModal();
            if (!modal && matchOrBtn && matchOrBtn.tagName) {
              const btnText = (matchOrBtn.innerText || "").replace(/\s+/g, " ").trim();
              stepLog.push(`clicked_btn:${btnText.slice(0, 30)}`);
              matchOrBtn.click();
              modal = await waitForCondition(() => findOfferModal(), 7000, 250);
            } else if (!modal) {
              stepLog.push("no_get_link_btn_found");
            }
          } else {
            stepLog.push("modal_already_open");
          }

          let linkShopee = null;
          let linkFb = null;

          if (modal) {
            stepLog.push("modal_opened");
            const inputsReady = await selectAdvancedMode(modal);
            if (inputsReady) {
              stepLog.push("inputs_ready");
              linkShopee = await generateLinkWithSubIds(modal, cleanSubId1, "Shopee", null);
              await sleep(450);
              linkFb = await generateLinkWithSubIds(modal, cleanSubId1, "FB", linkShopee);
            } else {
              stepLog.push("inputs_not_found");
            }
          } else {
            stepLog.push("modal_not_opened");
          }

          const fallbackMatch = (document.body ? document.body.innerText : "").match(SHORTLINK_RE);
          const fallbackLink = (modal ? readModalShortlink(modal) : null) || (fallbackMatch ? fallbackMatch[0] : null);
          const shopLinkEl = document.querySelector('a[href*="shopee.co.th/product/"], a[href*="-i."]');

          const debugInfo = {
            extension_version: "1.1.2",
            page_url: href,
            page_title: document.title || "",
            modal_found: Boolean(modal),
            modal_preview: modal ? (modal.innerText || "").replace(/\s+/g, " ").trim().slice(0, 220) : "",
            step_log: stepLog,
            visible_buttons: collectVisibleButtons().slice(0, 25).map((b) => `${b.tag}:${b.text}`),
          };

          sendResponse({
            ok: true,
            affiliate_link: linkShopee || linkFb || fallbackLink,
            affiliate_link_shopee: linkShopee || null,
            affiliate_link_fb: linkFb || null,
            sub_id_1: cleanSubId1,
            product_url: shopLinkEl ? shopLinkEl.href : null,
            debug_info: debugInfo,
          });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err.message,
            debug_info: {
              extension_version: "1.1.0",
              page_url: window.location.href || "",
              step_log: stepLog,
              exception: err.message,
            },
          });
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
