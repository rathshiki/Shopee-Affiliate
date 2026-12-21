"use client";

import React from "react";
import {
  ArrowRight,
  Check,
  Clapperboard,
  Film,
  Layers,
  Link2,
  ListChecks,
  Scissors,
  Volume2,
} from "lucide-react";

export type StudioStepId = 1 | 2 | 3 | 4 | 5;

export interface StudioStepMeta {
  id: StudioStepId;
  shortTitle: string;
  title: string;
  subtitle: string;
  done: boolean;
  badge: string;
}

interface StudioStepperProps {
  steps: StudioStepMeta[];
  activeStep: StudioStepId;
  viewAll: boolean;
  recommendedStep: StudioStepId;
  recommendedText: string;
  onSelectStep: (step: StudioStepId) => void;
  onToggleViewAll: () => void;
}

const STEP_ICONS: Record<StudioStepId, React.ReactNode> = {
  1: <Link2 className="h-3.5 w-3.5" />,
  2: <Clapperboard className="h-3.5 w-3.5" />,
  3: <Film className="h-3.5 w-3.5" />,
  4: <Volume2 className="h-3.5 w-3.5" />,
  5: <Scissors className="h-3.5 w-3.5" />,
};

export default function StudioStepper({
  steps,
  activeStep,
  viewAll,
  recommendedStep,
  recommendedText,
  onSelectStep,
  onToggleViewAll,
}: StudioStepperProps) {
  const completedCount = steps.filter((s) => s.done).length;

  return (
    <div className="sticky top-[65px] z-20 border-b border-slate-800/90 bg-[#080d19]/95 backdrop-blur-md">
      <div className="mx-auto max-w-7xl space-y-3 px-6 py-3">
        {/* Top Row: Step Progress Summary + Guided Next Action + View Mode Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/30 bg-orange-500/10 px-2.5 py-1 font-semibold text-orange-300">
              ความคืบหน้า {completedCount}/5 ขั้น
            </span>
            <span className="text-slate-300">
              <strong className="text-white">แนะนำตอนนี้:</strong> {recommendedText}
            </span>
            {!viewAll && activeStep !== recommendedStep && (
              <button
                type="button"
                onClick={() => onSelectStep(recommendedStep)}
                className="inline-flex items-center gap-1 rounded-lg border border-orange-500/40 bg-orange-500/15 px-2.5 py-1 text-[11px] font-semibold text-orange-200 transition hover:bg-orange-500/25"
              >
                ไปขั้นที่ {recommendedStep} <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleViewAll}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
              viewAll
                ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500 hover:text-white"
            }`}
          >
            {viewAll ? (
              <>
                <ListChecks className="h-3.5 w-3.5" /> โหมด: แสดงทุกขั้นพร้อมกัน
              </>
            ) : (
              <>
                <Layers className="h-3.5 w-3.5" /> โหมด: ทำทีละขั้น (แนะนำ)
              </>
            )}
          </button>
        </div>

        {/* 5-Step Clickable Stepper */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {steps.map((step) => {
            const isActive = !viewAll && activeStep === step.id;
            const isRecommended = recommendedStep === step.id && !step.done;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => onSelectStep(step.id)}
                className={`group flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                  isActive
                    ? "border-orange-500 bg-orange-500/15 shadow-md shadow-orange-500/10"
                    : step.done
                    ? "border-emerald-500/30 bg-emerald-950/20 hover:border-emerald-400/60"
                    : isRecommended
                    ? "border-amber-500/40 bg-amber-950/15 hover:border-amber-400"
                    : "border-slate-800 bg-[#0d1424] hover:border-slate-600"
                }`}
              >
                <div
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold transition ${
                    isActive
                      ? "bg-orange-500 text-white"
                      : step.done
                      ? "bg-emerald-500/20 text-emerald-300"
                      : isRecommended
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-slate-800 text-slate-400 group-hover:text-white"
                  }`}
                >
                  {step.done && !isActive ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    step.id
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span
                      className={`truncate text-xs font-bold ${
                        isActive
                          ? "text-white"
                          : step.done
                          ? "text-emerald-200"
                          : "text-slate-200"
                      }`}
                    >
                      {step.shortTitle}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-[10px]">
                    <span
                      className={`truncate ${
                        isActive
                          ? "text-orange-200"
                          : step.done
                          ? "text-emerald-300/80"
                          : "text-slate-400"
                      }`}
                    >
                      {step.badge}
                    </span>
                  </div>
                </div>

                <span
                  className={`hidden shrink-0 xl:inline-flex ${
                    isActive
                      ? "text-orange-300"
                      : step.done
                      ? "text-emerald-400/70"
                      : "text-slate-600"
                  }`}
                >
                  {STEP_ICONS[step.id]}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
