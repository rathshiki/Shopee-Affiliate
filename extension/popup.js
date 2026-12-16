const BACKEND_HTTP = "http://localhost:8000";

const statusDot = document.getElementById("status-dot");
const statusBadge = document.getElementById("status-badge");
const btnFetchOffer = document.getElementById("btn-fetch-offer");
const btnSendLink = document.getElementById("btn-send-link");
const btnOpenStudio = document.getElementById("btn-open-studio");
const btnReconnect = document.getElementById("btn-reconnect");
const manualUrlInput = document.getElementById("manual-url");
const popupMsg = document.getElementById("popup-msg");

async function refreshStatus() {
  chrome.runtime.sendMessage({ type: "GET_CONNECTION_STATUS" }, (resp) => {
    const connected = Boolean(resp && resp.connected);
    statusDot.className = `dot ${connected ? "online" : "offline"}`;
    statusBadge.textContent = connected ? "WS Connected" : "Disconnected";
  });
}

btnFetchOffer.addEventListener("click", async () => {
  popupMsg.textContent = "กำลังดึงข้อมูลสินค้าหน้านี้...";
  btnFetchOffer.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url || !tab.url.includes("affiliate.shopee.co.th/offer/product_offer")) {
      popupMsg.textContent = "กรุณาเปิดหน้า affiliate.shopee.co.th/offer/product_offer ก่อน";
      return;
    }
    const resp = await chrome.tabs.sendMessage(tab.id, { type: "TRIGGER_OFFER_FETCH" });
    if (resp && resp.ok) {
      popupMsg.textContent = `ส่งสินค้าเข้าแอปแล้ว ${resp.count} รายการ!`;
    } else {
      popupMsg.textContent = (resp && resp.error) || "ไม่พบสินค้าในหน้านี้";
    }
  } catch (err) {
    popupMsg.textContent = "ไม่สามารถติดต่อหน้าเว็บได้ ลองรีเฟรชหน้า Shopee ก่อน";
  } finally {
    btnFetchOffer.disabled = false;
  }
});

btnSendLink.addEventListener("click", async () => {
  const url = manualUrlInput.value.trim();
  if (!url) {
    popupMsg.textContent = "กรุณาวางลิงก์ Shopee ก่อน";
    return;
  }
  btnSendLink.disabled = true;
  popupMsg.textContent = "กำลังสร้างโปรเจกต์...";
  try {
    const res = await fetch(`${BACKEND_HTTP}/api/projects/manual-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        platform: "shopee",
        auto_pipeline_mode: "auto",
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Request failed");
    popupMsg.textContent = `เริ่มดึงข้อมูลแล้ว (Project #${data.project.id})`;
    manualUrlInput.value = "";
  } catch (err) {
    popupMsg.textContent = `Error: ${err.message}`;
  } finally {
    btnSendLink.disabled = false;
  }
});

btnOpenStudio.addEventListener("click", () => {
  chrome.tabs.create({ url: "http://localhost:3000" });
});

btnReconnect.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "RECONNECT_WS" }, () => {
    setTimeout(refreshStatus, 600);
  });
});

refreshStatus();
