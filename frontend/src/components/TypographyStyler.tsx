"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Eye, Palette, Sparkles, Type } from "lucide-react";

import { API_BASE } from "@/lib/api";
import type { FontItem, TextStyleConfig } from "@/lib/types";

interface TypographyStylerProps {
  fonts: FontItem[];
  headlineStyle: TextStyleConfig;
  subtitleStyle: TextStyleConfig;
  onChangeHeadline: (next: TextStyleConfig) => void;
  onChangeSubtitle: (next: TextStyleConfig) => void;
  includeHeadline: boolean;
  includeSubtitles: boolean;
  previewImageUrl?: string | null;
  previewVideoUrl?: string | null;
  sampleHeadline?: string;
  sampleSubtitle?: string;
}

const COLOR_SWATCHES = [
  "#FACC15", // Yellow
  "#FFFFFF", // White
  "#000000", // Black
  "#F97316", // Orange
  "#EC4899", // Pink
  "#22D3EE", // Cyan
  "#4ADE80", // Green
];

const STYLE_PRESETS: Array<{
  id: string;
  label: string;
  apply: (curr: TextStyleConfig) => TextStyleConfig;
}> = [
  {
    id: "classic_yellow",
    label: "ป้ายยาเหลืองขอบดำ",
    apply: (curr) => ({
      ...curr,
      text_color: "#FACC15",
      outline_color: "#000000",
      use_box: false,
      outline_width: 6,
      shadow_depth: 3,
    }),
  },
  {
    id: "pill_box",
    label: "ป้ายแถบพื้นหลังทึบ",
    apply: (curr) => ({
      ...curr,
      text_color: "#FACC15",
      bg_color: "#000000",
      outline_color: "#000000",
      use_box: true,
      outline_width: 6,
      shadow_depth: 0,
    }),
  },
  {
    id: "clean_white",
    label: "ขาวคลีนมินิมอล",
    apply: (curr) => ({
      ...curr,
      text_color: "#FFFFFF",
      outline_color: "#0F172A",
      use_box: false,
      outline_width: 3,
      shadow_depth: 3,
    }),
  },
  {
    id: "tiktok_pop",
    label: "ชมพู/ส้มสดใส",
    apply: (curr) => ({
      ...curr,
      text_color: "#FFFFFF",
      bg_color: "#EC4899",
      outline_color: "#F97316",
      use_box: true,
      outline_width: 6,
      shadow_depth: 0,
    }),
  },
];

function buildOutlineShadow(px: number, color: string, shadowPx: number): string {
  const shadows: string[] = [];
  if (px > 0) {
    const r = Math.max(1, px);
    const dirs = [
      [-r, -r],
      [0, -r],
      [r, -r],
      [-r, 0],
      [r, 0],
      [-r, r],
      [0, r],
      [r, r],
    ];
    for (const [dx, dy] of dirs) {
      shadows.push(`${dx.toFixed(1)}px ${dy.toFixed(1)}px 0 ${color}`);
    }
  }
  if (shadowPx > 0) {
    shadows.push(`0 ${(shadowPx * 1.4).toFixed(1)}px ${(shadowPx * 2.2).toFixed(1)}px rgba(0,0,0,0.75)`);
  }
  return shadows.join(", ");
}

export default function TypographyStyler({
  fonts,
  headlineStyle,
  subtitleStyle,
  onChangeHeadline,
  onChangeSubtitle,
  includeHeadline,
  includeSubtitles,
  previewImageUrl,
  previewVideoUrl,
  sampleHeadline,
  sampleSubtitle,
}: TypographyStylerProps) {
  const [activeTab, setActiveTab] = useState<"headline" | "subtitle">("headline");
  const [showSafeZone, setShowSafeZone] = useState(true);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [canvasWidth, setCanvasWidth] = useState(270);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setCanvasWidth(entry.contentRect.width);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = canvasWidth / 1080;

  // Inject @font-face declarations for real backend Thai TTF fonts
  const fontFaceCss = useMemo(() => {
    return fonts
      .map(
        (f) => `
@font-face {
  font-family: '${f.font_family}';
  src: url('${API_BASE}${f.url}') format('truetype');
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}`
      )
      .join("\n");
  }, [fonts]);

  const activeStyle = activeTab === "headline" ? headlineStyle : subtitleStyle;
  const updateActive = activeTab === "headline" ? onChangeHeadline : onChangeSubtitle;

  const headlineText = (sampleHeadline || "").trim() || "ตัวอย่างพาดหัวป้ายยา 10 วิ!";
  const subtitleText =
    (sampleSubtitle || "").trim() || "สวัสดีครับ ตัวนี้บอกเลยว่าคุ้มมาก กดตะกร้าซ้ายล่างได้เลย";

  function renderTextOverlayStyle(cfg: TextStyleConfig, defaultMarginR: number): React.CSSProperties {
    const posStyle: React.CSSProperties =
      cfg.alignment === 8
        ? { top: `${cfg.margin_v * scale}px` }
        : { bottom: `${cfg.margin_v * scale}px` };
    const marginL = cfg.margin_l ?? 70;
    const marginR = cfg.margin_r ?? defaultMarginR;

    return {
      position: "absolute",
      left: `${marginL * scale}px`,
      right: `${marginR * scale}px`,
      display: "flex",
      justifyContent: "center",
      textAlign: "center",
      pointerEvents: "none",
      ...posStyle,
    };
  }

  function renderSpanStyle(cfg: TextStyleConfig): React.CSSProperties {
    const fontSizePx = Math.max(9, cfg.font_size * scale);
    const strokePx = cfg.outline_width * scale;
    const shadowPx = cfg.shadow_depth * scale;

    if (cfg.use_box) {
      const padV = Math.max(2, (cfg.outline_width + 4) * scale);
      const padH = Math.max(4, (cfg.outline_width + 10) * scale);
      return {
        fontFamily: `'${cfg.font_family}', sans-serif`,
        fontWeight: 700,
        fontSize: `${fontSizePx}px`,
        lineHeight: 1.28,
        color: cfg.text_color,
        backgroundColor: cfg.bg_color || cfg.outline_color || "#000000",
        padding: `${padV}px ${padH}px`,
        borderRadius: `${Math.max(3, 8 * scale)}px`,
        boxDecorationBreak: "clone",
      };
    }

    return {
      fontFamily: `'${cfg.font_family}', sans-serif`,
      fontWeight: 700,
      fontSize: `${fontSizePx}px`,
      lineHeight: 1.28,
      color: cfg.text_color,
      textShadow: buildOutlineShadow(strokePx, cfg.outline_color, shadowPx),
    };
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#0b1120] p-5 space-y-4">
      {fontFaceCss && <style dangerouslySetInnerHTML={{ __html: fontFaceCss }} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-white">
            <Type className="h-4 w-4 text-amber-400" />
            Live Typography &amp; Subtitle Styler (ปรับแต่งตัวอักษร &amp; พรีวิวเรียลไทม์ 9:16)
          </h3>
          <p className="text-[11px] text-slate-400">
            สเกลตรง 1:1 กับความละเอียด 1080×1920 ของ FFmpeg (.ass) — ปรับแล้วเห็นผลบนภาพจริงทันที
          </p>
        </div>

        {/* Tab Switcher: Headline (A) vs Subtitle (B) */}
        <div className="inline-flex rounded-xl border border-slate-700 bg-[#070b14] p-1">
          <button
            type="button"
            onClick={() => setActiveTab("headline")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === "headline"
                ? "bg-amber-500 text-slate-950"
                : "text-slate-300 hover:text-white"
            }`}
          >
            (A) ข้อความพาดหัว (Headline)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("subtitle")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === "subtitle"
                ? "bg-violet-500 text-white"
                : "text-slate-300 hover:text-white"
            }`}
          >
            (B) ซับไตเติ้ล (Subtitle)
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        {/* Left 3 cols: Styler Controls */}
        <div className="space-y-4 lg:col-span-3">
          {/* 1-Click Style Presets */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              พรีเซ็ตสไตล์สำเร็จรูป (1-Click Presets)
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {STYLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => updateActive(preset.apply(activeStyle))}
                  className="rounded-xl border border-slate-700 bg-[#070b14] px-2.5 py-2 text-[11px] font-medium text-slate-200 transition hover:border-amber-400/60 hover:text-amber-200"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Font Family Selector */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-slate-200">
              ฟอนต์หลักยอดนิยม (6 สไตล์ รวม Google Sans Thai)
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {fonts
                .filter((f) => f.featured !== false)
                .map((f) => {
                  const selected = activeStyle.font_family === f.font_family;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => updateActive({ ...activeStyle, font_family: f.font_family })}
                      className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition ${
                        selected
                          ? "border-amber-500/70 bg-amber-500/10"
                          : "border-slate-800 bg-[#070b14] hover:border-slate-700"
                      }`}
                    >
                      <span
                        className="text-sm text-white"
                        style={{ fontFamily: `'${f.font_family}', sans-serif`, fontWeight: 700 }}
                      >
                        {f.label} — ทดสอบภาษาไทย
                      </span>
                      <span className="text-[10px] text-slate-400">{f.description}</span>
                    </button>
                  );
                })}
            </div>

            {/* Additional Thai Fonts Dropdown */}
            {fonts.some((f) => f.featured === false) && (() => {
              const extraFonts = fonts.filter((f) => f.featured === false);
              const selectedExtra = extraFonts.find(
                (f) => f.font_family === activeStyle.font_family
              );
              return (
                <div className="space-y-1.5 pt-1">
                  <label
                    htmlFor={`extra-font-select-${activeTab}`}
                    className="block text-[11px] font-medium text-slate-300"
                  >
                    เลือกฟอนต์ภาษาไทยอื่นๆ เพิ่มเติม ({extraFonts.length} แบบ)
                  </label>
                  <select
                    id={`extra-font-select-${activeTab}`}
                    value={selectedExtra ? selectedExtra.font_family : ""}
                    onChange={(e) => {
                      if (e.target.value) {
                        updateActive({ ...activeStyle, font_family: e.target.value });
                      }
                    }}
                    className={`w-full rounded-xl border px-3 py-2 text-xs text-white outline-none transition ${
                      selectedExtra
                        ? "border-amber-500/70 bg-amber-500/10"
                        : "border-slate-700 bg-[#070b14] hover:border-slate-600"
                    }`}
                  >
                    <option value="">
                      — เลือกฟอนต์ภาษาไทยเพิ่มเติม ({extraFonts.length} แบบ) —
                    </option>
                    {extraFonts.map((f) => (
                      <option key={f.id} value={f.font_family}>
                        {f.label} — {f.description}
                      </option>
                    ))}
                  </select>
                  {selectedExtra && (
                    <div
                      className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-1.5 text-sm text-amber-200"
                      style={{
                        fontFamily: `'${selectedExtra.font_family}', sans-serif`,
                        fontWeight: 700,
                      }}
                    >
                      ตัวอย่างฟอนต์ {selectedExtra.label}: ป้ายยาของดี รีวิวคุ้มค่า ส่งไว 100%
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Sliders & Color Pickers */}
          <div className="grid gap-4 rounded-xl border border-slate-800 bg-[#070b14] p-4 sm:grid-cols-2 text-xs">
            {/* Font Size */}
            <div className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-300">ขนาดตัวอักษร (1080×1920)</span>
                <strong className="text-amber-300">{activeStyle.font_size} px</strong>
              </div>
              <input
                type="range"
                min={36}
                max={96}
                step={2}
                value={activeStyle.font_size}
                onChange={(e) =>
                  updateActive({ ...activeStyle, font_size: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </div>

            {/* Outline Width */}
            <div className="space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-300">
                  {activeStyle.use_box ? "ระยะขอบกล่องพื้นหลัง" : "ความหนาขอบตัวอักษร"}
                </span>
                <strong className="text-amber-300">{activeStyle.outline_width} px</strong>
              </div>
              <input
                type="range"
                min={0}
                max={12}
                step={1}
                value={activeStyle.outline_width}
                onChange={(e) =>
                  updateActive({ ...activeStyle, outline_width: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </div>

            {/* Text Color */}
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-slate-300">
                <Palette className="h-3.5 w-3.5 text-slate-400" />
                สีตัวอักษร
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="color"
                  value={activeStyle.text_color}
                  onChange={(e) =>
                    updateActive({ ...activeStyle, text_color: e.target.value.toUpperCase() })
                  }
                  className="h-7 w-9 cursor-pointer rounded border border-slate-700 bg-transparent"
                />
                {COLOR_SWATCHES.map((c) => (
                  <button
                    key={`tc-${c}`}
                    type="button"
                    onClick={() => updateActive({ ...activeStyle, text_color: c })}
                    className={`h-5 w-5 rounded-full border ${
                      activeStyle.text_color.toUpperCase() === c
                        ? "border-white ring-2 ring-amber-400"
                        : "border-slate-600"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            {/* Outline / Box Background Color */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-300">
                  {activeStyle.use_box ? "สีกล่องพื้นหลังทึบ" : "สีขอบตัวอักษร"}
                </span>
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-sky-300">
                  <input
                    type="checkbox"
                    checked={activeStyle.use_box}
                    onChange={(e) =>
                      updateActive({ ...activeStyle, use_box: e.target.checked })
                    }
                    className="accent-sky-400"
                  />
                  ใช้แถบพื้นหลังทึบ
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="color"
                  value={activeStyle.use_box ? activeStyle.bg_color : activeStyle.outline_color}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    updateActive(
                      activeStyle.use_box
                        ? { ...activeStyle, bg_color: val, outline_color: val }
                        : { ...activeStyle, outline_color: val }
                    );
                  }}
                  className="h-7 w-9 cursor-pointer rounded border border-slate-700 bg-transparent"
                />
                {COLOR_SWATCHES.map((c) => (
                  <button
                    key={`oc-${c}`}
                    type="button"
                    onClick={() =>
                      updateActive(
                        activeStyle.use_box
                          ? { ...activeStyle, bg_color: c, outline_color: c }
                          : { ...activeStyle, outline_color: c }
                      )
                    }
                    className={`h-5 w-5 rounded-full border ${
                      (activeStyle.use_box ? activeStyle.bg_color : activeStyle.outline_color).toUpperCase() === c
                        ? "border-white ring-2 ring-sky-400"
                        : "border-slate-600"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            {/* Horizontal Alignment: Center (FB/IG/TikTok) vs Shopee Right Safe */}
            <div className="space-y-1.5 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-300">
                  ตำแหน่งแนวนอน ({activeTab === "headline" ? "พาดหัว" : "ซับไตเติ้ล"})
                </span>
                <span className="text-[10px] text-slate-400">
                  ขอบซ้าย {activeStyle.margin_l ?? 70}px / ขวา{" "}
                  {activeStyle.margin_r ?? (activeTab === "headline" ? 70 : 200)}px
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updateActive({ ...activeStyle, margin_l: 70, margin_r: 70 })
                  }
                  className={`rounded-xl border px-3 py-2 text-left text-[11px] transition ${
                    (activeStyle.margin_r ?? (activeTab === "headline" ? 70 : 200)) <= 100
                      ? "border-emerald-500/70 bg-emerald-500/15 font-semibold text-emerald-200"
                      : "border-slate-700 bg-[#0b1120] text-slate-300 hover:border-slate-600"
                  }`}
                >
                  <div>กลางจอ (FB / IG / TikTok)</div>
                  <div className="text-[10px] opacity-80">สมมาตร ซ้าย-ขวา 70px</div>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateActive({ ...activeStyle, margin_l: 70, margin_r: 210 })
                  }
                  className={`rounded-xl border px-3 py-2 text-left text-[11px] transition ${
                    (activeStyle.margin_r ?? (activeTab === "headline" ? 70 : 200)) > 100
                      ? "border-orange-500/70 bg-orange-500/15 font-semibold text-orange-200"
                      : "border-slate-700 bg-[#0b1120] text-slate-300 hover:border-slate-600"
                  }`}
                >
                  <div>หลบ UI ขวา (Shopee / ปุ่มขวา)</div>
                  <div className="text-[10px] opacity-80">เว้นขวา 210px กันโค้ดส่วนลดบัง</div>
                </button>
              </div>
            </div>

            {/* Alignment + MarginV Slider */}
            <div className="space-y-1.5 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-300">ตำแหน่งแนวตั้ง (อ้างอิงจากขอบบน/ล่าง)</span>
                <div className="flex items-center gap-2">
                  <select
                    value={activeStyle.alignment}
                    onChange={(e) =>
                      updateActive({
                        ...activeStyle,
                        alignment: Number(e.target.value) as 8 | 2,
                      })
                    }
                    className="rounded-lg border border-slate-700 bg-[#0b1120] px-2.5 py-1 text-[11px] text-white"
                  >
                    <option value={8}>ชิดด้านบน (Top MarginV)</option>
                    <option value={2}>ชิดด้านล่าง (Bottom MarginV)</option>
                  </select>
                  <strong className="text-amber-300">{activeStyle.margin_v} px</strong>
                </div>
              </div>
              <input
                type="range"
                min={60}
                max={960}
                step={10}
                value={activeStyle.margin_v}
                onChange={(e) =>
                  updateActive({ ...activeStyle, margin_v: Number(e.target.value) })
                }
                className="w-full accent-amber-400"
              />
            </div>
          </div>
        </div>

        {/* Right 2 cols: Live 9:16 Preview Canvas */}
        <div className="flex flex-col items-center justify-start gap-3 lg:col-span-2">
          <div className="flex w-full max-w-[290px] items-center justify-between text-xs">
            <span className="font-semibold text-slate-200">พรีวิว 9:16 แบบเรียลไทม์</span>
            <button
              type="button"
              onClick={() => setShowSafeZone((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                showSafeZone
                  ? "border-sky-500/50 bg-sky-500/15 text-sky-300"
                  : "border-slate-700 bg-slate-900 text-slate-400"
              }`}
            >
              <Eye className="h-3 w-3" /> Safe Zone
            </button>
          </div>

          <div
            ref={canvasRef}
            className="relative aspect-[9/16] w-full max-w-[290px] overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 shadow-2xl"
          >
            {/* Background: Shot 1 video frame or Keyframe / Hero image */}
            {previewVideoUrl ? (
              <video
                src={previewVideoUrl}
                muted
                playsInline
                loop
                autoPlay
                className="h-full w-full object-cover"
              />
            ) : previewImageUrl ? (
              <img
                src={previewImageUrl}
                alt="Live Typography Background"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-b from-slate-800 to-slate-950 text-xs text-slate-500">
                ไม่มีภาพพื้นหลัง (แสดงตัวอย่างบนพื้นดำ)
              </div>
            )}

            {/* Safe Zone Overlay (Top 15%, Right Icons 18%, Shopee Upper-Right Coupon, Bottom 25%) */}
            {showSafeZone && (
              <div className="pointer-events-none absolute inset-0 z-10">
                <div className="absolute inset-x-0 top-0 flex h-[15%] items-center justify-center border-b border-dashed border-amber-400/70 bg-amber-500/15 text-[10px] font-semibold text-amber-200">
                  Top UI 15% (288px)
                </div>
                {(headlineStyle.margin_r ?? 70) > 100 && (
                  <div className="absolute top-[15%] right-0 flex h-[27%] w-[18%] items-center justify-center border-b border-l border-dashed border-orange-400/70 bg-orange-500/15 px-1 text-center text-[9px] font-semibold text-orange-200">
                    Shopee โค้ด
                  </div>
                )}
                <div className="absolute bottom-[25%] right-0 top-[42%] flex w-[18%] items-center justify-center border-l border-dashed border-rose-400/70 bg-rose-500/15 text-[9px] font-semibold text-rose-200 [writing-mode:vertical-rl]">
                  Icons 18%
                </div>
                <div className="absolute inset-x-0 bottom-0 flex h-[25%] items-center justify-center border-t border-dashed border-rose-400/80 bg-rose-500/25 text-[10px] font-semibold text-rose-100">
                  Caption / ตะกร้า 25% (480px)
                </div>
              </div>
            )}

            {/* Live Headline Overlay */}
            {includeHeadline && (
              <div style={{ ...renderTextOverlayStyle(headlineStyle, 70), zIndex: 20 }}>
                <span style={renderSpanStyle(headlineStyle)}>{headlineText}</span>
              </div>
            )}

            {/* Live Subtitle Overlay */}
            {includeSubtitles && (
              <div style={{ ...renderTextOverlayStyle(subtitleStyle, 200), zIndex: 20 }}>
                <span style={renderSpanStyle(subtitleStyle)}>{subtitleText}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
