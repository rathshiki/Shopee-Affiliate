"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Chrome,
  Copy,
  ExternalLink,
  Filter,
  FolderKanban,
  Image as ImageIcon,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  TrendingUp,
  Video,
} from "lucide-react";

import SettingsModal from "@/components/SettingsModal";
import {
  WS_BASE,
  createManualLinkProject,
  createProjectFromProduct,
  fetchProductDetails,
  getAppSettings,
  getExtensionStatus,
  listProducts,
  listProjects,
  resolveMediaUrl,
  resumeCaptchaJob,
} from "@/lib/api";
import type { AppSettings, ExtensionStatus, Product, Project } from "@/lib/types";
import { APP_VERSION } from "@/lib/version";

export default function DashboardPage() {
  const router = useRouter();

  // Connection & status
  const [extStatus, setExtStatus] = useState<ExtensionStatus | null>(null);
  const [backendOnline, setBackendOnline] = useState<boolean>(true);
  const wsRef = useRef<WebSocket | null>(null);

  // Mode A: Manual Affiliate Link
  const [activeEntryTab, setActiveEntryTab] = useState<"manual" | "offer">("manual");
  const [manualUrl, setManualUrl] = useState("");
  const [autoMode, setAutoMode] = useState<"auto" | "manual_script">("auto");
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [manualFeedback, setManualFeedback] = useState<string | null>(null);

  // Mode B: Discovery & Sorting
  const [products, setProducts] = useState<Product[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<string>("commission_rate");
  const [minCommission, setMinCommission] = useState<string>("");
  const [hideUsed, setHideUsed] = useState<boolean>(false);

  // Per-product fetching state
  const [fetchingProductIds, setFetchingProductIds] = useState<Record<number, boolean>>({});
  const [creatingProjectForId, setCreatingProjectForId] = useState<number | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const loadSettings = useCallback(async () => {
    try {
      const cfg = await getAppSettings();
      setAppSettings(cfg);
    } catch {}
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const s = await getExtensionStatus();
      setExtStatus(s);
      setBackendOnline(true);
    } catch {
      setBackendOnline(false);
    }
  }, []);

  const loadProducts = useCallback(async () => {
    setLoadingProducts(true);
    try {
      const data = await listProducts({
        q: searchQuery || undefined,
        sort_by: sortBy,
        sort_dir: "desc",
        min_commission_rate: minCommission || undefined,
        hide_used: hideUsed,
      });
      setProducts(data);
    } catch {
      // Backend might be restarting
    } finally {
      setLoadingProducts(false);
    }
  }, [searchQuery, sortBy, minCommission, hideUsed]);

  const loadProjects = useCallback(async () => {
    try {
      const data = await listProjects();
      setProjects(data);
    } catch {}
  }, []);

  useEffect(() => {
    loadStatus();
    loadSettings();
    loadProducts();
    loadProjects();
  }, [loadStatus, loadSettings, loadProducts, loadProjects]);

  // Real-time Dashboard WebSocket
  useEffect(() => {
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      if (closed) return;
      try {
        const ws = new WebSocket(`${WS_BASE}/ws/dashboard`);
        wsRef.current = ws;

        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data);
            if (msg.event === "extension_status") {
              setExtStatus((prev) => ({
                connected: Boolean(msg.connected),
                active_connections: msg.active_connections ?? 0,
                extension_version: msg.extension_version ?? prev?.extension_version ?? null,
                last_seen_at: msg.last_seen_at ?? prev?.last_seen_at ?? null,
                pending_jobs: prev?.pending_jobs ?? 0,
                captcha_blocked_jobs: prev?.captcha_blocked_jobs ?? [],
              }));
            } else if (msg.event === "products_ingested") {
              setBannerMessage(
                `รับสินค้าใหม่จาก Chrome Extension แล้ว ${msg.total} รายการ (ใหม่ ${msg.inserted}, อัปเดต ${msg.updated})`
              );
              loadProducts();
            } else if (msg.event === "job_completed") {
              if (msg.job?.product_id) {
                setFetchingProductIds((prev) => ({ ...prev, [msg.job.product_id]: false }));
              }
              loadProducts();
              loadProjects();
              loadStatus();
            } else if (msg.event === "job_captcha" || msg.event === "job_failed") {
              if (msg.job?.product_id) {
                setFetchingProductIds((prev) => ({ ...prev, [msg.job.product_id]: false }));
              }
              loadStatus();
              loadProjects();
            }
          } catch {}
        };

        ws.onclose = () => {
          if (!closed) {
            reconnectTimer = setTimeout(connect, 4000);
          }
        };
      } catch {}
    }

    connect();
    const interval = setInterval(loadStatus, 15000);

    return () => {
      closed = true;
      clearInterval(interval);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) wsRef.current.close();
    };
  }, [loadProducts, loadProjects, loadStatus]);

  async function handleManualLinkSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manualUrl.trim()) return;
    setManualSubmitting(true);
    setManualFeedback(null);
    try {
      const res = await createManualLinkProject({
        url: manualUrl.trim(),
        platform: "shopee",
        auto_pipeline_mode: autoMode,
      });
      setManualUrl("");
      router.push(`/studio/${res.project.id}`);
    } catch (err) {
      setManualFeedback(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setManualSubmitting(false);
    }
  }

  async function handleFetchDetails(productId: number) {
    setFetchingProductIds((prev) => ({ ...prev, [productId]: true }));
    try {
      const res = await fetchProductDetails(productId);
      if (!res.extension_connected) {
        setBannerMessage(
          "ส่งงานเข้าคิวแล้ว (Extension ยังไม่ได้เชื่อมต่อ — งานจะรันทันทีที่เชื่อมต่อ Chrome Extension)"
        );
      } else {
        setBannerMessage(
          `กำลังดึงลิงก์ขั้นกว่า (Shopee + FB, Sub_id 1: ${res.sub_id_1 || "Auto"}) + รูปสินค้าทุกมุมในแท็บเบื้องหลัง (หน่วง 2–5 วินาที)...`
        );
      }
    } catch (err) {
      setFetchingProductIds((prev) => ({ ...prev, [productId]: false }));
      setBannerMessage(err instanceof Error ? err.message : "ไม่สามารถดึงรายละเอียดสินค้าได้");
    }
  }

  async function handleOpenStudio(productId: number, forceNew = false) {
    setCreatingProjectForId(productId);
    try {
      const project = await createProjectFromProduct({
        product_id: productId,
        auto_pipeline_mode: "auto",
        force_new: forceNew,
      });
      router.push(`/studio/${project.id}`);
    } catch (err) {
      setBannerMessage(err instanceof Error ? err.message : "ไม่สามารถเปิด Studio ได้");
      setCreatingProjectForId(null);
    }
  }

  const bestProjectByProductId = React.useMemo(() => {
    const map = new Map<number, Project>();
    const hasProgress = (p: Project) =>
      Boolean(
        (p.storyboard_3shot && p.storyboard_3shot.length > 0) ||
          (p.storyboard_multishot && p.storyboard_multishot.length > 0) ||
          (p.custom_script && p.custom_script.trim()) ||
          p.audio_path ||
          (p.srt_content && p.srt_content.trim())
      );
    for (const p of projects) {
      if (!p.product_id) continue;
      const cur = map.get(p.product_id);
      if (!cur || (!hasProgress(cur) && hasProgress(p))) {
        map.set(p.product_id, p);
      }
    }
    return map;
  }, [projects]);

  async function handleCopyAffiliateLink(url: string, label: string) {
    try {
      await navigator.clipboard.writeText(url);
      setBannerMessage(`คัดลอกลิงก์ ${label} แล้ว: ${url}`);
    } catch {
      setBannerMessage(`ไม่สามารถคัดลอกอัตโนมัติได้: ${url}`);
    }
  }

  async function handleResumeCaptcha(jobId: string) {
    try {
      await resumeCaptchaJob(jobId);
      setBannerMessage("กำลังดำเนินการต่อจากแท็บที่แก้ CAPTCHA แล้ว...");
      loadStatus();
    } catch (err) {
      setBannerMessage(err instanceof Error ? err.message : "Resume ไม่สำเร็จ");
    }
  }

  const captchaJobs = extStatus?.captcha_blocked_jobs || [];

  function getProjectProgress(proj: Project): {
    step: number;
    label: string;
    tone: "emerald" | "amber" | "rose" | "sky";
  } {
    if (proj.status === "captcha_blocked") {
      return { step: 1, label: "ติด CAPTCHA", tone: "amber" };
    }
    if (proj.status === "error") {
      return { step: 1, label: "มีข้อผิดพลาด", tone: "rose" };
    }
    const hasFinal = proj.assets?.some((a) => a.source_type === "final_video");
    if (hasFinal || proj.status === "completed") {
      return { step: 5, label: "✓ เสร็จพร้อมโพสต์", tone: "emerald" };
    }
    const hasAudio = Boolean(proj.audio_path || (proj.srt_content && proj.srt_content.trim()));
    if (hasAudio) {
      return { step: 4, label: "ขั้น 4/5 • รอ Render คลิป", tone: "emerald" };
    }
    const hasMedia = proj.assets?.some(
      (a) => a.source_type === "shot_video" || a.source_type === "generated_keyframe"
    );
    if (hasMedia) {
      return { step: 3, label: "ขั้น 3/5 • รอทำเสียงพากย์", tone: "sky" };
    }
    const hasBoard = Boolean(
      (proj.storyboard_3shot && proj.storyboard_3shot.length > 0) ||
        (proj.storyboard_multishot && proj.storyboard_multishot.length > 0) ||
        (proj.custom_script && proj.custom_script.trim())
    );
    if (hasBoard) {
      return { step: 2, label: "ขั้น 2/5 • รอทำภาพ/คลิปช็อต", tone: "sky" };
    }
    return { step: 1, label: "ขั้น 1/5 • รอวิจัย & เขียนบท", tone: "amber" };
  }

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0b1120]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-600 shadow-lg shadow-orange-500/20">
              <Video className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight text-white">
                <span>Affiliate Video Studio</span>
                <span className="rounded-md border border-orange-500/30 bg-orange-500/10 px-1.5 py-0.5 text-xs font-medium text-orange-300">
                  {APP_VERSION}
                </span>
              </h1>
              <p className="text-xs text-slate-400">
                Shopee Thailand Research &amp; AI Video Asset Hub (Phase 2)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Backend pill */}
            <div className="flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs">
              <span
                className={`h-2 w-2 rounded-full ${
                  backendOnline ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-rose-500"
                }`}
              />
              <span className="text-slate-300">
                Backend: {backendOnline ? "Online" : "Offline"}
              </span>
            </div>

            {/* Extension WS pill */}
            <div className="flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs">
              <Chrome className="h-3.5 w-3.5 text-slate-400" />
              <span
                className={`h-2 w-2 rounded-full ${
                  extStatus?.connected
                    ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                    : "bg-amber-400"
                }`}
              />
              <span className="text-slate-300">
                Extension WS: {extStatus?.connected ? "Connected" : "Waiting"}
              </span>
              {(extStatus?.pending_jobs ?? 0) > 0 && (
                <span className="rounded bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-orange-300">
                  {extStatus?.pending_jobs} jobs
                </span>
              )}
            </div>

            {/* Settings & Mode Button */}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-1.5 text-xs font-semibold text-slate-100 transition hover:border-orange-500/60 hover:text-orange-300"
            >
              <Settings className="h-3.5 w-3.5 text-orange-400" />
              ตั้งค่า API &amp; โหมดทำงาน
              {appSettings && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    appSettings.execution_mode === "prompt_only"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : appSettings.execution_mode === "full_auto"
                      ? "bg-purple-500/20 text-purple-300"
                      : "bg-sky-500/20 text-sky-300"
                  }`}
                >
                  {appSettings.execution_mode === "prompt_only"
                    ? "Prompt-Only"
                    : appSettings.execution_mode === "full_auto"
                    ? "Full Auto"
                    : "Auto"}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        {/* 3-Step Workflow Overview Strip */}
        <section className="rounded-2xl border border-slate-800/90 bg-[#0b1120] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider text-orange-300">
              ลำดับการใช้งาน (3 ขั้นตอนหลัก)
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              {!extStatus?.connected && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-amber-200">
                  <AlertTriangle className="h-3 w-3" />
                  Chrome Extension ยังไม่เชื่อมต่อ (เปิดหน้า Shopee หรือโหลด Extension ที่ chrome://extensions)
                </span>
              )}
              {appSettings && !appSettings.has_api_key && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 font-semibold text-rose-200 hover:bg-rose-500/25"
                >
                  <AlertTriangle className="h-3 w-3" />
                  ยังไม่ได้ใส่ GEMINI_API_KEY (คลิกตั้งค่า)
                </button>
              )}
              {backendOnline && extStatus?.connected && appSettings?.has_api_key && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-300">
                  <Check className="h-3 w-3" /> ระบบพร้อมทำงานครบทั้ง 3 ส่วน
                </span>
              )}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div className="flex items-start gap-3 rounded-xl border border-orange-500/30 bg-orange-500/5 p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-orange-500 text-xs font-bold text-white">
                1
              </span>
              <div>
                <div className="text-xs font-bold text-white">เลือกสินค้าที่จะทำคลิป</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  วางลิงก์ Shopee ด้านล่าง <strong className="text-slate-200">หรือ</strong> สลับแท็บไปเลือกจากรายการ Shopee Offer
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-slate-800 bg-[#0f172a]/80 p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-500/20 text-xs font-bold text-sky-300">
                2
              </span>
              <div>
                <div className="text-xs font-bold text-white">ทำคลิปทีละขั้นใน Studio</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  ในหน้า Studio แบ่งเป็น <strong className="text-slate-200">5 ขั้นชัดเจน</strong>: สินค้า → บท → ภาพ/คลิป → เสียงพากย์ → ตัดต่อ
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-slate-800 bg-[#0f172a]/80 p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-xs font-bold text-emerald-300">
                3
              </span>
              <div>
                <div className="text-xs font-bold text-white">ดาวน์โหลดคลิป &amp; แปะลิงก์โพสต์</div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  ได้ไฟล์ MP4 แนวตั้ง 9:16 พร้อมซับไทย + ปุ่มก๊อปลิงก์ <strong className="text-slate-200">Shopee / FB</strong> พร้อมลงทันที
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* CAPTCHA Alert Banner */}
        {captchaJobs.length > 0 && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-950/30 p-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
                <div>
                  <h3 className="text-sm font-semibold text-amber-200">
                    Shopee ตรวจพบ CAPTCHA / หน้ายืนยันตัวตน ({captchaJobs.length} งาน)
                  </h3>
                  <p className="mt-0.5 text-xs text-amber-300/80">
                    กรุณาแก้ CAPTCHA ในแท็บ Chrome ที่เปิดค้างไว้ แล้วกดปุ่ม &ldquo;แก้แล้ว Resume&rdquo; หรือเปิด Studio เพื่อวางข้อมูลเอง
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {captchaJobs.map((job) => (
                  <div key={job.job_id} className="flex items-center gap-2">
                    <button
                      onClick={() => handleResumeCaptcha(job.job_id)}
                      className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      แก้แล้ว Resume ({job.job_id.slice(0, 8)})
                    </button>
                    {job.project_id && (
                      <Link
                        href={`/studio/${job.project_id}`}
                        className="rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/10"
                      >
                        วางข้อมูลเองใน Studio
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Toast / Banner */}
        {bannerMessage && (
          <div className="flex items-center justify-between rounded-xl border border-sky-500/30 bg-sky-950/30 px-4 py-3 text-xs text-sky-200">
            <span>{bannerMessage}</span>
            <button
              onClick={() => setBannerMessage(null)}
              className="text-sky-400 hover:text-sky-200"
            >
              ปิด
            </button>
          </div>
        )}

        {/* STEP 1: Create New Project (2 Clear Tabs: Paste Link vs Shopee Offer List) */}
        <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-[#0f172a] via-[#111b33] to-[#0f172a] p-6 shadow-xl space-y-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-500 text-sm font-bold text-white shadow-lg shadow-orange-500/25">
                1
              </div>
              <div>
                <h2 className="text-base font-bold text-white">
                  เริ่มสร้างโปรเจกต์ใหม่ — เลือกสินค้าที่จะทำคลิป
                </h2>
                <p className="text-xs text-slate-400">
                  เลือก 1 จาก 2 วิธีด้านขวา: วางลิงก์สินค้าที่เลือกไว้แล้ว หรือเลือกจากแค็ตตาล็อก Shopee Offer
                </p>
              </div>
            </div>

            <div className="inline-flex rounded-xl border border-slate-700 bg-[#070b14] p-1">
              <button
                type="button"
                onClick={() => setActiveEntryTab("manual")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                  activeEntryTab === "manual"
                    ? "bg-orange-500 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Link2 className="h-3.5 w-3.5" />
                วิธีที่ 1: วางลิงก์เอง
              </button>
              <button
                type="button"
                onClick={() => setActiveEntryTab("offer")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                  activeEntryTab === "offer"
                    ? "bg-emerald-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <TrendingUp className="h-3.5 w-3.5" />
                วิธีที่ 2: จาก Shopee Offer ({products.length})
              </button>
            </div>
          </div>

          {activeEntryTab === "manual" ? (
            <form onSubmit={handleManualLinkSubmit} className="space-y-4">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-orange-300">
                  ขั้น 1.1 — วางลิงก์ Affiliate (s.shopee.co.th) หรือ URL สินค้า Shopee
                </div>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <input
                    type="url"
                    required
                    value={manualUrl}
                    onChange={(e) => setManualUrl(e.target.value)}
                    placeholder="วางลิงก์ที่นี่ เช่น https://s.shopee.co.th/xxxxx หรือ https://shopee.co.th/product/..."
                    className="flex-1 rounded-xl border border-slate-700 bg-[#070b14] px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-orange-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={manualSubmitting}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-orange-500/20 transition hover:brightness-110 disabled:opacity-60"
                  >
                    {manualSubmitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    ดึงข้อมูล &amp; เปิด Studio
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Quick toggle before clicking start */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-300">
                  ขั้น 1.2 — เลือกรูปแบบการทำงานหลังดึงข้อมูลสินค้าเสร็จ
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                      autoMode === "auto"
                        ? "border-orange-500/60 bg-orange-500/10"
                        : "border-slate-800 bg-[#0b1120] hover:border-slate-700"
                    }`}
                  >
                    <input
                      type="radio"
                      name="auto_pipeline_mode"
                      checked={autoMode === "auto"}
                      onChange={() => setAutoMode("auto")}
                      className="mt-1 accent-orange-500"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        แนะนำ: ให้ AI วิเคราะห์และเขียนบทให้อัตโนมัติ
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        ดึงรูป → วิจัยจุดขาย/คัดภาพ Hero → วิเคราะห์เสียง → เขียนบทและแตกฉาก 3-Shot / Multi-Shot ให้ทันที
                      </div>
                    </div>
                  </label>

                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                      autoMode === "manual_script"
                        ? "border-sky-500/60 bg-sky-500/10"
                        : "border-slate-800 bg-[#0b1120] hover:border-slate-700"
                    }`}
                  >
                    <input
                      type="radio"
                      name="auto_pipeline_mode"
                      checked={autoMode === "manual_script"}
                      onChange={() => setAutoMode("manual_script")}
                      className="mt-1 accent-sky-500"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        ดึงข้อมูลมารอไว้ก่อน (สำหรับพิมพ์/แก้บทเอง)
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        หยุดรอหลังดึงข้อมูลและรูปครบ เพื่อให้คุณพิมพ์หรือวางบทพากย์เองก่อนสร้าง Prompt
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {manualFeedback && (
                <p className="text-xs text-rose-400">{manualFeedback}</p>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              {/* Mini 3-step guide for Shopee Offer Discovery */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-950/15 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-slate-200">
                  <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-bold text-emerald-300">
                    ลำดับใช้งาน
                  </span>
                  <span>
                    <strong>1)</strong> เปิด{" "}
                    <a
                      href="https://affiliate.shopee.co.th/offer/product_offer"
                      target="_blank"
                      rel="noreferrer"
                      className="text-orange-400 underline hover:text-orange-300"
                    >
                      หน้า Shopee Offer
                    </a>{" "}
                    แล้วกด &ldquo;Fetch สินค้าหน้านี้เข้าแอป&rdquo; ใน Extension
                  </span>
                  <span className="text-slate-500">→</span>
                  <span>
                    <strong>2)</strong> กด <strong>&ldquo;ขั้น 1: ดึงรูป + ลิงก์&rdquo;</strong>
                  </span>
                  <span className="text-slate-500">→</span>
                  <span>
                    <strong>3)</strong> กดปุ่มสีส้ม <strong>&ldquo;ขั้น 2: เปิดทำคลิป →&rdquo;</strong>
                  </span>
                </div>
              </div>

              {/* Filter & Sort Controls */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ค้นหาชื่อสินค้า / item_id..."
                    className="w-52 rounded-lg border border-slate-700 bg-[#070b14] py-2 pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:border-orange-500 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1.5 text-xs">
                  <Filter className="h-3.5 w-3.5 text-slate-400" />
                  <span className="text-slate-400">คอมฯขั้นต่ำ %:</span>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={minCommission}
                    onChange={(e) => setMinCommission(e.target.value)}
                    placeholder="0"
                    className="w-12 bg-transparent text-white focus:outline-none"
                  />
                </div>

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-orange-500 focus:outline-none"
                >
                  <option value="commission_rate">เรียงตาม Commission Rate (%)</option>
                  <option value="estimated_commission">เรียงตาม Estimated Commission (THB)</option>
                  <option value="sales_count">เรียงตาม ยอดขาย / ความนิยม</option>
                  <option value="newest">เรียงตาม ล่าสุด</option>
                </select>

                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={hideUsed}
                    onChange={(e) => setHideUsed(e.target.checked)}
                    className="accent-orange-500"
                  />
                  ซ่อนที่เคยใช้แล้ว
                </label>

                <button
                  onClick={loadProducts}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingProducts ? "animate-spin" : ""}`} />
                  รีเฟรช
                </button>
              </div>

              {/* Product Discovery Table / List */}
              {loadingProducts && products.length === 0 ? (
                <div className="flex items-center justify-center py-12 text-sm text-slate-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> กำลังโหลดรายการสินค้า...
                </div>
              ) : products.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-700 bg-[#0b1120] px-6 py-12 text-center">
                  <p className="text-sm font-medium text-slate-300">
                    ยังไม่มีสินค้าที่ดึงมาจากหน้า Shopee Offer
                  </p>
                  <p className="mt-1.5 text-xs text-slate-500">
                    เปิดหน้า Shopee Affiliate Offer แล้วกดปุ่ม{" "}
                    <strong>&ldquo;Fetch สินค้าหน้านี้เข้าแอป&rdquo;</strong> จาก Chrome Extension หรือสลับไปใช้{" "}
                    <strong>วิธีที่ 1: วางลิงก์เอง</strong>
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400">
                        <th className="py-3 pr-4 font-medium">สินค้า</th>
                        <th className="px-3 py-3 font-medium">ราคา</th>
                        <th className="px-3 py-3 font-medium">คอมฯ %</th>
                        <th className="px-3 py-3 font-medium">Est. Comm</th>
                        <th className="px-3 py-3 font-medium">ยอดขาย</th>
                        <th className="px-3 py-3 font-medium">สถานะ</th>
                        <th className="py-3 pl-3 text-right font-medium">กดตามลำดับ (1 → 2)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {products.map((product) => {
                        const isFetching = Boolean(fetchingProductIds[product.id]);
                        const existingProj = bestProjectByProductId.get(product.id);
                        const coverSrc = resolveMediaUrl(
                          product.assets?.[0]?.public_url || product.cover_image_url
                        );
                        return (
                          <tr key={product.id} className="hover:bg-slate-800/30">
                            <td className="py-3.5 pr-4">
                              <div className="flex items-center gap-3">
                                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
                                  {coverSrc ? (
                                    <img
                                      src={coverSrc}
                                      alt={product.title}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center text-slate-600">
                                      <ImageIcon className="h-5 w-5" />
                                    </div>
                                  )}
                                </div>
                                <div className="max-w-md">
                                  <div className="line-clamp-2 font-semibold text-white">
                                    {product.title}
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                                    <span>ID: {product.item_id}</span>
                                    {product.product_url && (
                                      <a
                                        href={product.product_url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-0.5 text-sky-400 hover:underline"
                                      >
                                        เปิดหน้าเว็บ <ExternalLink className="h-3 w-3" />
                                      </a>
                                    )}
                                    {product.affiliate_sub_id_1 && (
                                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                                        Sub1: {product.affiliate_sub_id_1}
                                      </span>
                                    )}
                                  </div>
                                  {(product.affiliate_link_shopee || product.affiliate_link_fb || product.affiliate_link) && (
                                    <div className="mt-2 space-y-1 text-[11px]">
                                      {product.affiliate_link_shopee && (
                                        <div className="flex items-center gap-1.5 rounded-md border border-orange-500/25 bg-orange-500/10 px-2 py-1">
                                          <span className="shrink-0 rounded bg-orange-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-orange-200">
                                            Shopee
                                          </span>
                                          <a
                                            href={product.affiliate_link_shopee}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="min-w-0 flex-1 truncate font-mono text-orange-200 hover:underline"
                                          >
                                            {product.affiliate_link_shopee}
                                          </a>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleCopyAffiliateLink(product.affiliate_link_shopee!, "Shopee")
                                            }
                                            title="คัดลอกลิงก์ Shopee"
                                            className="shrink-0 rounded p-0.5 text-orange-300 hover:bg-orange-500/20"
                                          >
                                            <Copy className="h-3 w-3" />
                                          </button>
                                        </div>
                                      )}
                                      {product.affiliate_link_fb && (
                                        <div className="flex items-center gap-1.5 rounded-md border border-sky-500/25 bg-sky-500/10 px-2 py-1">
                                          <span className="shrink-0 rounded bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                                            FB
                                          </span>
                                          <a
                                            href={product.affiliate_link_fb}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="min-w-0 flex-1 truncate font-mono text-sky-200 hover:underline"
                                          >
                                            {product.affiliate_link_fb}
                                          </a>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleCopyAffiliateLink(product.affiliate_link_fb!, "FB")
                                            }
                                            title="คัดลอกลิงก์ FB"
                                            className="shrink-0 rounded p-0.5 text-sky-300 hover:bg-sky-500/20"
                                          >
                                            <Copy className="h-3 w-3" />
                                          </button>
                                        </div>
                                      )}
                                      {!product.affiliate_link_shopee &&
                                        !product.affiliate_link_fb &&
                                        product.affiliate_link && (
                                          <div className="flex items-center gap-1.5 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-1">
                                            <span className="shrink-0 rounded bg-emerald-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                                              Link
                                            </span>
                                            <a
                                              href={product.affiliate_link}
                                              target="_blank"
                                              rel="noreferrer"
                                              className="min-w-0 flex-1 truncate font-mono text-emerald-200 hover:underline"
                                            >
                                              {product.affiliate_link}
                                            </a>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleCopyAffiliateLink(product.affiliate_link!, "Affiliate")
                                              }
                                              title="คัดลอกลิงก์"
                                              className="shrink-0 rounded p-0.5 text-emerald-300 hover:bg-emerald-500/20"
                                            >
                                              <Copy className="h-3 w-3" />
                                            </button>
                                          </div>
                                        )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-3.5 font-medium text-slate-200">
                              {product.price_text || (product.price != null ? `฿${product.price.toLocaleString()}` : "-")}
                            </td>
                            <td className="px-3 py-3.5">
                              {product.commission_rate != null ? (
                                <span className="rounded-md bg-emerald-500/15 px-2 py-1 font-semibold text-emerald-300">
                                  {product.commission_rate}%
                                </span>
                              ) : (
                                <span className="text-slate-500">-</span>
                              )}
                            </td>
                            <td className="px-3 py-3.5 font-semibold text-amber-300">
                              {product.estimated_commission != null
                                ? `฿${product.estimated_commission.toLocaleString()}`
                                : "-"}
                            </td>
                            <td className="px-3 py-3.5 text-slate-300">
                              {product.sales_text || (product.sales_count != null ? product.sales_count.toLocaleString() : "-")}
                            </td>
                            <td className="px-3 py-3.5">
                              <div className="flex flex-col gap-1">
                                {product.is_used_in_project && (
                                  <span className="inline-flex w-fit items-center gap-1 rounded-full bg-purple-500/15 px-2 py-0.5 text-[10px] font-medium text-purple-300">
                                    <CheckCircle2 className="h-3 w-3" /> เคยใช้แล้ว
                                  </span>
                                )}
                                {product.details_fetched ? (
                                  <span className="inline-flex w-fit items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                                    ✓ รูป {product.gallery_images.length || product.assets.length} มุม
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-slate-500">ยังไม่ดึงรูปทุกมุม</span>
                                )}
                                {(product.affiliate_link_shopee || product.affiliate_link_fb || product.affiliate_link) && (
                                  <span className="inline-flex w-fit rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                                    {product.affiliate_link_shopee && product.affiliate_link_fb
                                      ? "✓ ลิงก์ Shopee + FB"
                                      : "✓ มีลิงก์"}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 pl-3 text-right">
                              <div className="flex flex-wrap justify-end gap-2">
                                <button
                                  onClick={() => handleFetchDetails(product.id)}
                                  disabled={isFetching}
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition disabled:opacity-60 ${
                                    product.details_fetched
                                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                                      : "border-slate-700 bg-slate-800 text-slate-200 hover:border-orange-500/50 hover:text-orange-300"
                                  }`}
                                >
                                  {isFetching ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <ImageIcon className="h-3.5 w-3.5" />
                                  )}
                                  {product.details_fetched ? "ขั้น 1: ดึงซ้ำ" : "ขั้น 1: ดึงรูป + ลิงก์"}
                                </button>
                                <button
                                  onClick={() => handleOpenStudio(product.id, false)}
                                  disabled={creatingProjectForId === product.id}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-orange-500 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-orange-400 disabled:opacity-60"
                                >
                                  {creatingProjectForId === product.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Video className="h-3.5 w-3.5" />
                                  )}
                                  {existingProj ? `ขั้น 2: ทำต่องาน #${existingProj.id}` : "ขั้น 2: เปิดทำคลิป →"}
                                </button>
                                {existingProj && (
                                  <button
                                    onClick={() => handleOpenStudio(product.id, true)}
                                    disabled={creatingProjectForId === product.id}
                                    title="สร้างโปรเจกต์ใหม่เอี่ยมแยกต่างหากสำหรับสินค้านี้"
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-orange-500/50 hover:text-white disabled:opacity-60"
                                  >
                                    + ใหม่
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>

        {/* STEP 2: Continue Existing Projects with Clear 5-Step Progress */}
        {projects.length > 0 && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/20 text-xs font-bold text-sky-300">
                  2
                </div>
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                    <FolderKanban className="h-4 w-4 text-sky-400" />
                    งานที่ทำค้างไว้ / โปรเจกต์ล่าสุด ({projects.length})
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    คลิกการ์ดเพื่อเข้าไปทำต่อจากขั้นตอนที่ค้างไว้ในหน้า Studio
                  </p>
                </div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {projects.slice(0, 8).map((proj) => {
                const prog = getProjectProgress(proj);
                return (
                  <Link
                    key={proj.id}
                    href={`/studio/${proj.id}`}
                    className="group flex flex-col justify-between rounded-xl border border-slate-800 bg-[#0f172a] p-4 transition hover:border-orange-500/50 hover:bg-[#121c33]"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                          #{proj.id}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            prog.tone === "emerald"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : prog.tone === "amber"
                              ? "bg-amber-500/15 text-amber-300"
                              : prog.tone === "rose"
                              ? "bg-rose-500/15 text-rose-300"
                              : "bg-sky-500/15 text-sky-300"
                          }`}
                        >
                          {prog.label}
                        </span>
                      </div>

                      {/* 5-segment progress indicator */}
                      <div className="mt-2.5 grid grid-cols-5 gap-1">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <div
                            key={n}
                            className={`h-1.5 rounded-full ${
                              n <= prog.step
                                ? prog.step === 5
                                  ? "bg-emerald-400"
                                  : "bg-orange-400"
                                : "bg-slate-800"
                            }`}
                          />
                        ))}
                      </div>

                      <h3 className="mt-2.5 line-clamp-2 text-xs font-semibold text-white group-hover:text-orange-300">
                        {proj.name}
                      </h3>

                      {(proj.affiliate_link_shopee || proj.affiliate_link_fb || proj.affiliate_link) && (
                        <div className="mt-2.5 space-y-1 border-t border-slate-800/80 pt-2 text-[10px]">
                          {proj.affiliate_sub_id_1 && (
                            <div className="truncate font-mono text-slate-400">
                              Sub_id 1: <span className="text-slate-200">{proj.affiliate_sub_id_1}</span>
                            </div>
                          )}
                          {proj.affiliate_link_shopee && (
                            <div className="flex items-center justify-between gap-1.5 rounded bg-orange-500/10 px-1.5 py-0.5 text-orange-300">
                              <span className="shrink-0 font-semibold">Shopee:</span>
                              <span className="truncate font-mono text-slate-200">
                                {proj.affiliate_link_shopee}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleCopyAffiliateLink(proj.affiliate_link_shopee!, "Shopee");
                                }}
                                title="คัดลอกลิงก์ Shopee"
                                className="shrink-0 rounded p-0.5 text-orange-300 hover:bg-orange-500/20"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                          {proj.affiliate_link_fb && (
                            <div className="flex items-center justify-between gap-1.5 rounded bg-sky-500/10 px-1.5 py-0.5 text-sky-300">
                              <span className="shrink-0 font-semibold">FB:</span>
                              <span className="truncate font-mono text-slate-200">
                                {proj.affiliate_link_fb}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleCopyAffiliateLink(proj.affiliate_link_fb!, "FB");
                                }}
                                title="คัดลอกลิงก์ FB"
                                className="shrink-0 rounded p-0.5 text-sky-300 hover:bg-sky-500/20"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                          {!proj.affiliate_link_shopee && !proj.affiliate_link_fb && proj.affiliate_link && (
                            <div className="flex items-center justify-between gap-1.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">
                              <span className="shrink-0 font-semibold">Link:</span>
                              <span className="truncate font-mono text-slate-200">
                                {proj.affiliate_link}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleCopyAffiliateLink(proj.affiliate_link!, "Affiliate");
                                }}
                                title="คัดลอกลิงก์"
                                className="shrink-0 rounded p-0.5 text-emerald-300 hover:bg-emerald-500/20"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-slate-800/70 pt-2.5 text-[11px] text-slate-400">
                      <span>{proj.auto_pipeline_mode === "auto" ? "Auto Pipeline" : "Custom Script"}</span>
                      <span className="inline-flex items-center gap-1 font-semibold text-orange-300 group-hover:text-orange-200">
                        เข้าไปทำต่อ <ArrowUpRight className="h-3 w-3" />
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={(cfg) => {
          setAppSettings(cfg);
          setBannerMessage(
            `บันทึกการตั้งค่าแล้ว (โหมด: ${
              cfg.execution_mode === "prompt_only"
                ? "Prompt-Only"
                : cfg.execution_mode === "full_auto"
                ? "Full Auto"
                : "Auto"
            })`
          );
        }}
      />
    </div>
  );
}
