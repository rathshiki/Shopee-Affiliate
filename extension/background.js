const BACKEND_HTTP = "http://localhost:8000";
const BACKEND_WS = "ws://localhost:8000/ws/extension";
const EXT_VERSION = "1.1.2";

let ws = null;
let reconnectTimer = null;
let heartbeatTimer = null;
let wsConnected = false;

// Track active captcha tabs by job_id
const activeJobTabs = new Map();

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  try {
    ws = new WebSocket(BACKEND_WS);
  } catch (err) {
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    wsConnected = true;
    chrome.storage.local.set({ wsConnected: true, lastConnectedAt: new Date().toISOString() });
    ws.send(JSON.stringify({ type: "hello", version: EXT_VERSION }));

    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "ping" }));
      }
    }, 20000);
  };

  ws.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === "DISPATCH_JOB") {
        handleDispatchedJob(msg);
      } else if (msg.type === "RESUME_CAPTCHA_JOB") {
        handleResumeCaptchaJob(msg);
      }
    } catch (err) {
      console.error("[AVS] WS message error:", err);
    }
  };

  ws.onclose = () => {
    wsConnected = false;
    chrome.storage.local.set({ wsConnected: false });
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    scheduleReconnect();
  };

  ws.onerror = () => {
    wsConnected = false;
  };
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, 4000);
}

function sendWs(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

async function reportJobOutcome(jobId, payload) {
  const sent = sendWs({ job_id: jobId, ...payload });
  if (!sent) {
    // REST fallback if WS briefly reconnecting
    try {
      await fetch(`${BACKEND_HTTP}/api/extension/jobs/${jobId}/result`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      console.error("[AVS] REST fallback failed:", err);
    }
  }
}

function waitForTabComplete(tabId, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }, timeoutMs);

    function listener(updatedId, changeInfo, tab) {
      if (updatedId === tabId && changeInfo.status === "complete") {
        // If still on shortlink redirect host, keep waiting briefly
        const url = (tab && tab.url) || "";
        if (url.includes("s.shopee.co.th") || url.includes("shp.ee")) {
          return;
        }
        if (!done) {
          done = true;
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function scrapeProductWithRetry(tabId, maxAttempts = 10) {
  let lastRespWithTitle = null;
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 1800 : 1300));
    try {
      const resp = await chrome.tabs.sendMessage(tabId, {
        type: "SCRAPE_PRODUCT_PAGE",
        triggerScroll: i === 2 || i === 5,
      });
      if (resp) {
        if (resp.captcha_required) return resp;
        if (resp.gallery_images && resp.gallery_images.length > 0) {
          return resp;
        }
        if (resp.title) {
          lastRespWithTitle = resp;
        }
      }
    } catch (_) {
      // Content script might still be initializing after redirect; inject fallback if needed
      if (i === 1 || i === 3) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId },
            files: ["content_product.js"],
          });
        } catch (_) {}
      }
    }
  }
  return lastRespWithTitle;
}

async function extractOfferDetailWithRetry(tabId, payload, maxAttempts = 6) {
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 1500 : 1200));
    try {
      const resp = await chrome.tabs.sendMessage(tabId, {
        type: "EXTRACT_AFFILIATE_OFFER_DETAIL",
        sub_id_1: payload.sub_id_1 || "",
        sub_id_2_list: payload.sub_id_2_list || ["Shopee", "FB"],
      });
      if (resp && (resp.ok || resp.captcha_required)) {
        return resp;
      }
    } catch (_) {
      if (i === 1 || i === 3) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId },
            files: ["content_offer.js"],
          });
        } catch (_) {}
      }
    }
  }
  return null;
}

async function focusCaptchaTab(tab, jobId) {
  try {
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId) {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
  } catch (_) {}
  chrome.notifications.create(`captcha_${jobId}`, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "Shopee CAPTCHA Detected",
    message: "กรุณาแก้ CAPTCHA ในแท็บ Shopee ที่เปิดอยู่ แล้วกด Resume ในแอป",
  });
}

async function handleDispatchedJob(msg) {
  const { job_id: jobId, job_type: jobType, payload } = msg;
  sendWs({ type: "job_running", job_id: jobId });

  if (jobType === "RESOLVE_AND_SCRAPE_LINK") {
    let tab = null;
    try {
      tab = await chrome.tabs.create({ url: payload.url, active: false });
      activeJobTabs.set(jobId, tab.id);
      sendWs({ type: "job_running", job_id: jobId, tab_id: tab.id });

      await waitForTabComplete(tab.id, 22000);
      const scraped = await scrapeProductWithRetry(tab.id);

      if (!scraped) {
        await chrome.tabs.remove(tab.id).catch(() => {});
        activeJobTabs.delete(jobId);
        await reportJobOutcome(jobId, {
          type: "job_result",
          success: false,
          error_message: "ไม่สามารถดึงข้อมูลจากหน้าสินค้า Shopee ได้ (หมดเวลาหรือหน้าโหลดไม่สมบูรณ์)",
        });
        return;
      }

      if (scraped.captcha_required) {
        await focusCaptchaTab(tab, jobId);
        await reportJobOutcome(jobId, {
          type: "job_captcha",
          success: false,
          captcha_required: true,
          captcha_url: scraped.captcha_url,
          error_message: scraped.error_message,
          tab_id: tab.id,
        });
        return;
      }

      // Close background tab cleanly on success
      await chrome.tabs.remove(tab.id).catch(() => {});
      activeJobTabs.delete(jobId);

      await reportJobOutcome(jobId, {
        type: "job_result",
        success: true,
        data: {
          ...scraped,
          affiliate_link: payload.url,
        },
      });
    } catch (err) {
      if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
      activeJobTabs.delete(jobId);
      await reportJobOutcome(jobId, {
        type: "job_result",
        success: false,
        error_message: err.message || "Unexpected error while scraping link",
      });
    }
    return;
  }

  if (jobType === "FETCH_AFFILIATE_LINK_AND_GALLERY") {
    let tab = null;
    try {
      let affiliateLink = null;
      let affiliateLinkShopee = null;
      let affiliateLinkFb = null;
      let subId1 = payload.sub_id_1 || null;
      let offerDebug = null;
      let productUrl = payload.product_url;

      // Step 1: Open offer_url and generate both advanced (ขั้นกว่า) affiliate links (Shopee & FB)
      if (payload.offer_url) {
        tab = await chrome.tabs.create({ url: payload.offer_url, active: false });
        activeJobTabs.set(jobId, tab.id);
        await waitForTabComplete(tab.id, 18000);
        const offerDetail = await extractOfferDetailWithRetry(tab.id, payload);
        if (offerDetail && offerDetail.debug_info) {
          offerDebug = offerDetail.debug_info;
        }
        if (offerDetail && offerDetail.captcha_required) {
          await focusCaptchaTab(tab, jobId);
          await reportJobOutcome(jobId, {
            type: "job_captcha",
            success: false,
            captcha_required: true,
            captcha_url: offerDetail.captcha_url,
            error_message: offerDetail.error_message,
            tab_id: tab.id,
          });
          return;
        }
        if (offerDetail && offerDetail.ok) {
          if (offerDetail.affiliate_link) affiliateLink = offerDetail.affiliate_link;
          if (offerDetail.affiliate_link_shopee) affiliateLinkShopee = offerDetail.affiliate_link_shopee;
          if (offerDetail.affiliate_link_fb) affiliateLinkFb = offerDetail.affiliate_link_fb;
          if (offerDetail.sub_id_1) subId1 = offerDetail.sub_id_1;
          if (offerDetail.product_url && offerDetail.product_url.includes("shopee.co.th/product")) {
            productUrl = offerDetail.product_url;
          }
        } else if (!offerDebug) {
          offerDebug = {
            extension_version: EXT_VERSION,
            note: "extractOfferDetailWithRetry returned null or !ok",
          };
        }
      }

      if (payload.links_only) {
        if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
        activeJobTabs.delete(jobId);
        await reportJobOutcome(jobId, {
          type: "job_result",
          success: true,
          data: {
            item_id: payload.item_id,
            shop_id: payload.shop_id,
            product_url: productUrl,
            affiliate_link: affiliateLink || affiliateLinkShopee || affiliateLinkFb || null,
            affiliate_link_shopee: affiliateLinkShopee,
            affiliate_link_fb: affiliateLinkFb,
            sub_id_1: subId1,
            offer_debug: offerDebug,
          },
        });
        return;
      }

      // Step 2: Navigate to product page to scrape full gallery images & specs
      const targetProductUrl =
        productUrl && !productUrl.includes("affiliate.shopee.co.th")
          ? productUrl
          : payload.shop_id && payload.item_id
          ? `https://shopee.co.th/product/${payload.shop_id}/${payload.item_id}`
          : affiliateLink || payload.offer_url;

      if (!tab) {
        tab = await chrome.tabs.create({ url: targetProductUrl, active: false });
        activeJobTabs.set(jobId, tab.id);
      } else {
        await chrome.tabs.update(tab.id, { url: targetProductUrl });
      }

      await waitForTabComplete(tab.id, 22000);
      const scraped = await scrapeProductWithRetry(tab.id);

      if (!scraped) {
        await chrome.tabs.remove(tab.id).catch(() => {});
        activeJobTabs.delete(jobId);
        await reportJobOutcome(jobId, {
          type: "job_result",
          success: false,
          error_message: "ไม่สามารถดึงรูปและรายละเอียดจากหน้าสินค้า Shopee ได้",
        });
        return;
      }

      if (scraped.captcha_required) {
        await focusCaptchaTab(tab, jobId);
        await reportJobOutcome(jobId, {
          type: "job_captcha",
          success: false,
          captcha_required: true,
          captcha_url: scraped.captcha_url,
          error_message: scraped.error_message,
          tab_id: tab.id,
        });
        return;
      }

      await chrome.tabs.remove(tab.id).catch(() => {});
      activeJobTabs.delete(jobId);

      await reportJobOutcome(jobId, {
        type: "job_result",
        success: true,
        data: {
          ...scraped,
          affiliate_link: affiliateLink || affiliateLinkShopee || affiliateLinkFb || scraped.affiliate_link || null,
          affiliate_link_shopee: affiliateLinkShopee,
          affiliate_link_fb: affiliateLinkFb,
          sub_id_1: subId1,
          offer_debug: offerDebug,
        },
      });
    } catch (err) {
      if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
      activeJobTabs.delete(jobId);
      await reportJobOutcome(jobId, {
        type: "job_result",
        success: false,
        error_message: err.message || "Unexpected error while fetching product details",
      });
    }
  }
}

async function handleResumeCaptchaJob(msg) {
  const { job_id: jobId, tab_id: tabId } = msg;
  const targetTabId = tabId || activeJobTabs.get(jobId);
  if (!targetTabId) {
    await reportJobOutcome(jobId, {
      type: "job_result",
      success: false,
      error_message: "ไม่พบแท็บที่เปิดค้างไว้ กรุณาลองใหม่อีกครั้ง",
    });
    return;
  }

  try {
    const scraped = await scrapeProductWithRetry(targetTabId, 6);
    if (!scraped || scraped.captcha_required) {
      await reportJobOutcome(jobId, {
        type: "job_captcha",
        success: false,
        captcha_required: true,
        captcha_url: (scraped && scraped.captcha_url) || msg.captcha_url,
        error_message: "ยังติดหน้ายืนยันตัวตนอยู่ กรุณาแก้ CAPTCHA ให้เสร็จก่อนกด Resume",
        tab_id: targetTabId,
      });
      return;
    }

    await chrome.tabs.remove(targetTabId).catch(() => {});
    activeJobTabs.delete(jobId);

    await reportJobOutcome(jobId, {
      type: "job_result",
      success: true,
      data: scraped,
    });
  } catch (err) {
    await reportJobOutcome(jobId, {
      type: "job_result",
      success: false,
      error_message: err.message,
    });
  }
}

// Listen to messages from content scripts and popup
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;

  if (msg.type === "GET_CONNECTION_STATUS") {
    sendResponse({ connected: wsConnected });
    return;
  }

  if (msg.type === "RECONNECT_WS") {
    connectWebSocket();
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === "INGEST_OFFER_PRODUCTS") {
    fetch(`${BACKEND_HTTP}/api/products/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        platform: "shopee",
        source_url: msg.sourceUrl || "",
        items: msg.items || [],
      }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const txt = await res.text();
          throw new Error(txt || `HTTP ${res.status}`);
        }
        return res.json();
      })
      .then((data) => sendResponse({ ok: true, ...data }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});

// Keepalive alarm for MV3 service worker
chrome.alarms.create("avs_ws_keepalive", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "avs_ws_keepalive") {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      connectWebSocket();
    } else {
      ws.send(JSON.stringify({ type: "ping" }));
    }
  }
});

chrome.runtime.onInstalled.addListener(() => {
  connectWebSocket();
});

chrome.runtime.onStartup.addListener(() => {
  connectWebSocket();
});

connectWebSocket();
