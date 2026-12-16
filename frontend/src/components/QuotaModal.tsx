"use client";

import React from "react";
import { AlertTriangle, KeyRound, Sparkles, X } from "lucide-react";

interface QuotaModalProps {
  open: boolean;
  detail?: string | null;
  onClose: () => void;
  onSwitchPromptOnly: () => void;
  onOpenSettings: () => void;
}

export default function QuotaModal({
  open,
  detail,
  onClose,
  onSwitchPromptOnly,
  onOpenSettings,
}: QuotaModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-amber-500/40 bg-[#0b1120] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-amber-200">
                แจ้งเตือนเครดิต / โควตา Gemini API
              </h2>
              <p className="text-[11px] text-slate-400">INSUFFICIENT_CREDITS_OR_QUOTA</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-6">
          <p className="text-sm font-medium leading-relaxed text-white">
            เครดิตหรือโควตา API ไม่เพียงพอสำหรับขั้นตอนนี้ (เช่น Search Grounding หรือเจนภาพอัตโนมัติ)
            ต้องการสลับเป็นโหมด &lsquo;เจนเฉพาะบท + Prompt&rsquo; เพื่อนำไปเจนภาพเองบนแอป Gemini ไหม?
          </p>

          {detail && (
            <div className="rounded-xl border border-slate-800 bg-[#070b14] p-3 text-xs text-slate-400">
              {detail}
            </div>
          )}

          <div className="flex flex-col gap-2.5 pt-2 sm:flex-row">
            <button
              type="button"
              onClick={onSwitchPromptOnly}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-2.5 text-xs font-semibold text-white hover:brightness-110"
            >
              <Sparkles className="h-4 w-4" />
              สลับเป็นโหมดเจนเฉพาะ Prompt (ฟรี)
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
            >
              <KeyRound className="h-4 w-4 text-orange-400" />
              ใส่ API Key ใหม่ / ไปหน้าตั้งค่า
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
