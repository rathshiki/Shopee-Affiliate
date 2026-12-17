"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Settings,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";

import { QuotaError, getAppSettings, testApiConnection, updateAppSettings } from "@/lib/api";
import type { AppSettings, ExecutionMode } from "@/lib/types";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: (settings: AppSettings) => void;
}

const TEXT_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
];

const IMAGE_MODELS = [
  "gemini-2.5-flash-image",
  "imagen-3.0-generate-002",
];

const VIDEO_MODELS = [
  "veo-3.1-fast-generate-preview",
  "veo-3.1-generate-preview",
  "gemini-omni-1.2-flash",
];

export default function SettingsModal({ open, onClose, onSaved }: SettingsModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [hasKey, setHasKey] = useState(false);
  const [maskedKey, setMaskedKey] = useState("");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);

  const [hasFalKey, setHasFalKey] = useState(false);
  const [maskedFalKey, setMaskedFalKey] = useState("");
  const [falKeyInput, setFalKeyInput] = useState("");
  const [showFalKey, setShowFalKey] = useState(false);

  const [textModel, setTextModel] = useState("gemini-3.5-flash-lite");
  const [imageModel, setImageModel] = useState("gemini-2.5-flash-image");
  const [videoModel, setVideoModel] = useState("veo-3.1-fast-generate-preview");
  const [comfyUrl, setComfyUrl] = useState("http://127.0.0.1:8188");
  const [comfyDir, setComfyDir] = useState("");
  const [executionMode, setExecutionMode] = useState<ExecutionMode>("auto_fallback");

  const [testResult, setTestResult] = useState<{
    type: "ok" | "quota" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setTestResult(null);
    getAppSettings()
      .then((s) => {
        setHasKey(s.has_api_key);
        setMaskedKey(s.api_key_masked);
        setHasFalKey(Boolean(s.has_fal_key));
        setMaskedFalKey(s.fal_api_key_masked || "");
        setTextModel(s.gemini_text_model || "gemini-3.5-flash-lite");
        setImageModel(s.gemini_image_model || "gemini-2.5-flash-image");
        setVideoModel(s.gemini_video_model || "veo-3.1-fast-generate-preview");
        setComfyUrl(s.comfyui_url || "http://127.0.0.1:8188");
        setComfyDir(s.comfyui_dir || "");
        setExecutionMode(s.execution_mode || "auto_fallback");
        setApiKeyInput("");
        setFalKeyInput("");
      })
      .catch((err) => {
        setTestResult({
          type: "error",
          text: err instanceof Error ? err.message : "โหลดการตั้งค่าไม่สำเร็จ",
        });
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  async function handleTestApi() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testApiConnection({
        gemini_api_key: apiKeyInput.trim() || undefined,
        gemini_text_model: textModel.trim() || undefined,
      });
      setTestResult({
        type: "ok",
        text: `เชื่อมต่อสำเร็จ! โมเดล ${res.model} พร้อมใช้งาน (Reply: ${res.reply})`,
      });
    } catch (err) {
      if (err instanceof QuotaError) {
        setTestResult({
          type: "quota",
          text: `คีย์ถูกต้องแต่ติดข้อจำกัดเครดิต/โควตา (${err.message}) — แนะนำใช้ Prompt-Only Mode ได้ฟรี`,
        });
      } else {
        setTestResult({
          type: "error",
          text: err instanceof Error ? err.message : "ทดสอบการเชื่อมต่อไม่สำเร็จ",
        });
      }
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setTestResult(null);
    try {
      const updated = await updateAppSettings({
        gemini_api_key: apiKeyInput.trim() || undefined,
        gemini_text_model: textModel.trim(),
        gemini_image_model: imageModel.trim(),
        gemini_video_model: videoModel.trim(),
        fal_api_key: falKeyInput.trim() || undefined,
        comfyui_url: comfyUrl.trim() || "http://127.0.0.1:8188",
        comfyui_dir: comfyDir.trim(),
        execution_mode: executionMode,
      });
      setHasKey(updated.has_api_key);
      setMaskedKey(updated.api_key_masked);
      setHasFalKey(Boolean(updated.has_fal_key));
      setMaskedFalKey(updated.fal_api_key_masked || "");
      setApiKeyInput("");
      setFalKeyInput("");
      onSaved?.(updated);
      onClose();
    } catch (err) {
      setTestResult({
        type: "error",
        text: err instanceof Error ? err.message : "บันทึกการตั้งค่าไม่สำเร็จ",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-700 bg-[#0b1120] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/15 text-orange-400">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">ตั้งค่า API Key &amp; โหมดการทำงาน</h2>
              <p className="text-[11px] text-slate-400">
                บันทึกลง SQLite และใช้งานได้ทันทีโดยไม่ต้องรีสตาร์ต Backend
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-14 text-xs text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> กำลังโหลดการตั้งค่า...
          </div>
        ) : (
          <form onSubmit={handleSave} className="max-h-[82vh] space-y-5 overflow-y-auto p-6">
            {/* API Key Input */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <KeyRound className="h-3.5 w-3.5 text-orange-400" />
                  GEMINI_API_KEY
                </label>
                {hasKey ? (
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300">
                    บันทึกไว้แล้ว: {maskedKey}
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-medium text-amber-300">
                    ยังไม่ได้ใส่ API Key
                  </span>
                )}
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type={showKey ? "text" : "password"}
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={
                      hasKey
                        ? "เว้นว่างไว้เพื่อใช้คีย์เดิม หรือวางคีย์ใหม่เพื่อเปลี่ยน..."
                        : "วาง AIza... Gemini API Key ที่นี่"
                    }
                    className="w-full rounded-xl border border-slate-700 bg-[#070b14] py-2.5 pl-3 pr-10 text-xs text-white placeholder-slate-500 focus:border-orange-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleTestApi}
                  disabled={testing}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3.5 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-60"
                >
                  {testing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  ทดสอบการเชื่อมต่อ API
                </button>
              </div>
            </div>

            {/* Test Result */}
            {testResult && (
              <div
                className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                  testResult.type === "ok"
                    ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200"
                    : testResult.type === "quota"
                    ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
                    : "border-rose-500/40 bg-rose-950/30 text-rose-200"
                }`}
              >
                {testResult.type === "ok" ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                ) : (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                )}
                <span>{testResult.text}</span>
              </div>
            )}

            {/* Model Names */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  โมเดลข้อความ &amp; วิเคราะห์ (Text/Vision Model)
                </label>
                <input
                  list="text-model-options"
                  value={textModel}
                  onChange={(e) => setTextModel(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-orange-500 focus:outline-none"
                />
                <datalist id="text-model-options">
                  {TEXT_MODELS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {TEXT_MODELS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setTextModel(m)}
                      className={`rounded-md border px-2 py-0.5 text-[10px] ${
                        textModel === m
                          ? "border-orange-500/60 bg-orange-500/15 text-orange-300"
                          : "border-slate-700 bg-slate-900 text-slate-400 hover:text-white"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  โมเดลเจนภาพ (Image Model)
                </label>
                <input
                  list="image-model-options"
                  value={imageModel}
                  onChange={(e) => setImageModel(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-orange-500 focus:outline-none"
                />
                <datalist id="image-model-options">
                  {IMAGE_MODELS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Video Generation Model & Optional FAL_API_KEY */}
            <div className="grid gap-4 rounded-xl border border-slate-800 bg-[#070b14]/60 p-3.5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  โมเดลเจนวิดีโอ Google (Video Model)
                </label>
                <input
                  list="video-model-options"
                  value={videoModel}
                  onChange={(e) => setVideoModel(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-orange-500 focus:outline-none"
                />
                <datalist id="video-model-options">
                  {VIDEO_MODELS.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {VIDEO_MODELS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setVideoModel(m)}
                      className={`rounded-md border px-2 py-0.5 text-[10px] ${
                        videoModel === m
                          ? "border-orange-500/60 bg-orange-500/15 text-orange-300"
                          : "border-slate-700 bg-slate-900 text-slate-400 hover:text-white"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-300">
                    FAL_API_KEY (ไม่บังคับ • สายประหยัด)
                  </label>
                  {hasFalKey ? (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                      {maskedFalKey}
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-500">ใช้ได้เฉพาะตอนเลือก Wan/Hailuo/Kling</span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showFalKey ? "text" : "password"}
                    value={falKeyInput}
                    onChange={(e) => setFalKeyInput(e.target.value)}
                    placeholder={
                      hasFalKey
                        ? "เว้นว่างเพื่อใช้คีย์เดิม หรือวางคีย์ใหม่..."
                        : "วาง fal.ai API Key (ถ้าใช้ Wan/Hailuo/Kling)"
                    }
                    className="w-full rounded-xl border border-slate-700 bg-[#070b14] py-2 pl-3 pr-9 text-xs text-white placeholder-slate-500 focus:border-orange-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowFalKey((v) => !v)}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
                  >
                    {showFalKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Pinokio ComfyUI URL
                </label>
                <input
                  type="text"
                  value={comfyUrl}
                  onChange={(e) => setComfyUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8188"
                  className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  ComfyUI Folder (เว้นว่าง = ตรวจจับ Pinokio อัตโนมัติ)
                </label>
                <input
                  type="text"
                  value={comfyDir}
                  onChange={(e) => setComfyDir(e.target.value)}
                  placeholder="เช่น G:\pinokio\api\comfy.git\app"
                  className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-orange-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Execution Mode (3 options) */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-200">
                โหมดการทำงาน (Execution Mode)
              </label>
              <div className="grid gap-2.5">
                {[
                  {
                    value: "auto_fallback" as ExecutionMode,
                    title:
                      "Auto (รันเต็มระบบอัตโนมัติ — ถ้าเครดิตไม่พอให้เด้งถามเพื่อสลับเป็น Prompt-Only)",
                    desc: "ใช้ Search Grounding + Vision + Script อัตโนมัติ แต่หากติดโควตา/402/403/429 จะถามสลับโหมดทันที",
                  },
                  {
                    value: "prompt_only" as ExecutionMode,
                    title:
                      "Prompt-Only Mode (บังคับเจนเฉพาะบท + Prompt สำหรับเอาไปทำภาพเองบนแอป Gemini)",
                    desc: "ข้าม Search Grounding และข้ามการเจนภาพผ่าน API เน้นสร้างบท + ชุด Prompt พร้อมคัดลอกไปวางในแอป Gemini ฟรี",
                  },
                  {
                    value: "full_auto" as ExecutionMode,
                    title: "Full Auto Mode (บังคับรันครบทุกขั้นตอนจนจบ)",
                    desc: "รันครบทุกขั้นและ fallback ข้อมูลหน้า Shopee อัตโนมัติหาก Search Grounding ติดข้อจำกัดแผนฟรี",
                  },
                ].map((opt) => (
                  <label
                    key={opt.value}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                      executionMode === opt.value
                        ? "border-orange-500/60 bg-orange-500/10"
                        : "border-slate-800 bg-[#070b14] hover:border-slate-700"
                    }`}
                  >
                    <input
                      type="radio"
                      name="execution_mode"
                      checked={executionMode === opt.value}
                      onChange={() => setExecutionMode(opt.value)}
                      className="mt-1 accent-orange-500"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">{opt.title}</div>
                      <div className="mt-0.5 text-[11px] text-slate-400">{opt.desc}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-3 border-t border-slate-800 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                บันทึกการตั้งค่า
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
