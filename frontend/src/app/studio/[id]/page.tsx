"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Film,
  FolderOutput,
  Globe,
  Image as ImageIcon,
  Link2,
  Loader2,
  Mic,
  MicOff,
  Music,
  Pin,
  PinOff,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Save,
  Scissors,
  Settings,
  Sparkles,
  Star,
  Trash2,
  Undo2,
  Upload,
  Video,
  Volume2,
  Wand2,
} from "lucide-react";

import QuotaModal from "@/components/QuotaModal";
import SettingsModal from "@/components/SettingsModal";
import StudioStepper, {
  type StudioStepId,
  type StudioStepMeta,
} from "@/components/StudioStepper";
import TypographyStyler from "@/components/TypographyStyler";
import {
  API_BASE,
  QuotaError,
  WS_BASE,
  deleteBgm,
  deleteProjectShot,
  draftCustomScript,
  exportProjectPack,
  fetchProjectAffiliateLinks,
  generateFromCustomScript,
  generateKeyframes,
  generateShotVideos,
  generateSingleShotVideo,
  generateTTS,
  getAppSettings,
  getComfyuiStatus,
  getExtensionStatus,
  getProject,
  listBgm,
  listFonts,
  listTtsVoices,
  listVideoTiers,
  openProjectImagesFolder,
  prepareTtsScript,
  regenerateShot,
  renderProjectVideo,
  resolveMediaUrl,
  resumeCaptchaJob,
  runFullPhase2,
  runProjectDirector,
  runProjectResearch,
  setHeroAsset,
  submitManualFallback,
  suggestSceneBackground,
  toggleAssetPin,
  updateAppSettings,
  updateProject,
  updateProjectSrt,
  uploadBgm,
  uploadReferenceAssetsBatch,
  uploadShotKeyframe,
  uploadShotVideo,
} from "@/lib/api";
import type {
  AppSettings,
  BgmItem,
  ExportPackResult,
  ExtensionJob,
  FontItem,
  HeadlineSegment,
  ProductAsset,
  Project,
  RenderVideoResult,
  StoryboardShot,
  TTSSentenceItem,
  TTSVoiceItem,
  TextStyleConfig,
  VideoBudgetTier,
  ComfyUIStatus,
} from "@/lib/types";

const VISUAL_PRESETS = [
  "Hand-held Showcase (POV มือถือจับหมุนโชว์สินค้า)",
  "Lifestyle Usage Demo (สาธิตการใช้งานจริง)",
  "ASMR Unboxing & Texture (แกะกล่องโชว์ผิวสัมผัส)",
  "Full Review Showcase (รีวิวเน้นจุดขายและสเปก)",
  "Live Seller Desk Showcase (ไลฟ์ขายของ วางสวยๆ หยิบจับ/ชี้จุดเด่น)",
  "Mirror Selfie Fashion (เซลฟี่หน้ากระจกเต็มตัว — สำหรับเสื้อผ้า/แฟชั่น)",
];

const SCENE_BACKGROUND_CHIPS = [
  "บรรยากาศห้องนั่งเล่นในบ้าน โต๊ะไม้โทนอบอุ่น",
  "โกดังสินค้า / คลังพัสดุมีกล่องวางซ้อนด้านหลัง",
  "โต๊ะในห้องครัว / เคาน์เตอร์ครัวสว่างสะอาดตา",
  "สวนหลังบ้าน / ระเบียงบ้านแสงธรรมชาติ",
  "เคาน์เตอร์อ่างล้างหน้าในห้องน้ำ / มุมซักล้าง",
  "ร้านอะไหล่ / มุมอู่ซ่อมรถมีชั้นวางของ",
  "โต๊ะรีวิวสกินแคร์/น้ำหอม สตูดิโอไลฟ์ขายของ",
  "โต๊ะทำงาน / มุมแอดมินสายเทคและแกดเจ็ต",
];

const MIRROR_SELFIE_SCENE_CHIPS = [
  "หน้ากระจกเต็มตัวในห้องนอนมินิมอล แสงธรรมชาติจากหน้าต่าง",
  "หน้ากระจกเต็มตัวมุมแต่งตัวในคอนโด โทนอบอุ่นสมจริง",
  "หน้ากระจกเต็มตัวโถงทางเดิน / ผนังไม้เรียบหรู แสงนุ่มธรรมชาติ",
  "หน้ากระจกเต็มตัวในห้องลองชุด / บูทีคแฟชั่นสไตล์มินิมอล",
  "หน้ากระจกเต็มตัวมุมคาเฟ่ / สตูดิโอสตรีทแสงธรรมชาติ",
];

interface StudioUndoSnapshot {
  label?: string;
  affiliateLink: string;
  affiliateLinkShopee: string;
  affiliateLinkFb: string;
  affiliateSubId1: string;
  audioMode: string;
  visualPreset: string;
  sceneBackground: string;
  customScript: string;
  shots3: StoryboardShot[];
  shotsMulti: StoryboardShot[];
  ttsSentences: TTSSentenceItem[];
  srtDraft: string;
  selectedBgm: string;
  bgmVolume: number;
  includeHeadline: boolean;
  headlinePosition: "top" | "bottom_mid";
  headlineMode: "per_shot" | "independent";
  independentHeadlines: HeadlineSegment[];
  syncDurationToVoiceover: boolean;
  includeSubtitles: boolean;
  includeVoiceover: boolean;
  keepOriginalAudio: boolean;
  headlineStyle: TextStyleConfig;
  subtitleStyle: TextStyleConfig;
}

const MAX_UNDO_HISTORY = 30;

export default function StudioProjectPage() {
  const params = useParams();
  const projectId = Number(params.id);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeStep, setActiveStep] = useState<StudioStepId>(1);
  const [viewAllSteps, setViewAllSteps] = useState<boolean>(false);
  const didAutoSelectStepRef = useRef<boolean>(false);
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [progressStep, setProgressStep] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hideProjectError, setHideProjectError] = useState(false);
  const [captchaJob, setCaptchaJob] = useState<ExtensionJob | null>(null);

  // Editable studio settings
  const [affiliateLink, setAffiliateLink] = useState("");
  const [affiliateLinkShopee, setAffiliateLinkShopee] = useState("");
  const [affiliateLinkFb, setAffiliateLinkFb] = useState("");
  const [affiliateSubId1, setAffiliateSubId1] = useState("");
  const [audioMode, setAudioMode] = useState("auto");
  const [visualPreset, setVisualPreset] = useState(VISUAL_PRESETS[3]);
  const [sceneBackground, setSceneBackground] = useState("");
  const [sceneBgReason, setSceneBgReason] = useState<string | null>(null);
  const [scenePresets, setScenePresets] = useState<string[]>(SCENE_BACKGROUND_CHIPS);
  const [suggestingSceneBg, setSuggestingSceneBg] = useState(false);
  const [openingImagesFolder, setOpeningImagesFolder] = useState(false);
  const [imagesFolderPath, setImagesFolderPath] = useState<string | null>(null);
  const [customScript, setCustomScript] = useState("");
  const [draftScriptStyle, setDraftScriptStyle] = useState(
    "รีวิวป้ายยาแบบเพื่อนเล่า (เป็นกันเอง)"
  );
  const [draftScriptLength, setDraftScriptLength] = useState<
    "short_15s" | "medium_25s" | "detailed_40s"
  >("short_15s");
  const [draftScriptNotes, setDraftScriptNotes] = useState("");

  // Storyboard tabs & editable state
  const [activeBoardTab, setActiveBoardTab] = useState<"3shot" | "multishot">("3shot");
  const [shots3, setShots3] = useState<StoryboardShot[]>([]);
  const [shotsMulti, setShotsMulti] = useState<StoryboardShot[]>([]);
  const [showSafeZone, setShowSafeZone] = useState<boolean>(true);
  const [uploadingShotKey, setUploadingShotKey] = useState<string | null>(null);
  const [regeneratingShotKey, setRegeneratingShotKey] = useState<string | null>(null);
  const [deletingShotKey, setDeletingShotKey] = useState<string | null>(null);
  const [deleteShotModal, setDeleteShotModal] = useState<{
    shotMode: "3shot" | "multishot";
    shot: StoryboardShot;
    index: number;
    total: number;
    nextShotNumber: number | null;
    prevShotNumber: number | null;
    hasScript: boolean;
    hasOnScreenText: boolean;
  } | null>(null);
  const [videoTiers, setVideoTiers] = useState<VideoBudgetTier[]>([]);
  const [selectedVideoTier, setSelectedVideoTier] = useState<string>("veo_fast");
  const [videoGenScope, setVideoGenScope] = useState<
    "hybrid_hook_demo" | "all_missing" | "all_force"
  >("hybrid_hook_demo");
  const [generatingVideoShotKey, setGeneratingVideoShotKey] = useState<string | null>(null);
  const [comfyStatus, setComfyStatus] = useState<ComfyUIStatus | null>(null);

  // Phase 3: Thai TTS + SRT + Export
  const [ttsMode, setTtsMode] = useState<"3shot" | "multishot" | "custom">("3shot");
  const [ttsVoice, setTtsVoice] = useState("google-th-female");
  const [ttsRate, setTtsRate] = useState("+10%");
  const [ttsVoices, setTtsVoices] = useState<TTSVoiceItem[]>([]);
  const [ttsSentences, setTtsSentences] = useState<TTSSentenceItem[]>([]);
  const [ttsScriptPreparedMode, setTtsScriptPreparedMode] = useState<string | null>(null);
  const [ttsNotice, setTtsNotice] = useState<string | null>(null);
  const [srtDraft, setSrtDraft] = useState("");
  const [audioBust, setAudioBust] = useState<number>(Date.now());
  const [exportResult, setExportResult] = useState<ExportPackResult | null>(null);

  // Phase 4: Shot Videos, BGM & Auto Video Assembler
  const [uploadingVideoKey, setUploadingVideoKey] = useState<string | null>(null);
  const [shotPreviewMode, setShotPreviewMode] = useState<Record<string, "video" | "image">>({});
  const [bgmList, setBgmList] = useState<BgmItem[]>([]);
  const [selectedBgm, setSelectedBgm] = useState<string>("");
  const [bgmVolume, setBgmVolume] = useState<number>(0.18);
  const [includeHeadline, setIncludeHeadline] = useState<boolean>(true);
  const [headlinePosition, setHeadlinePosition] = useState<"top" | "bottom_mid">("top");
  const [headlineMode, setHeadlineMode] = useState<"per_shot" | "independent">("per_shot");
  const [independentHeadlines, setIndependentHeadlines] = useState<HeadlineSegment[]>([]);
  const [syncDurationToVoiceover, setSyncDurationToVoiceover] = useState<boolean>(true);
  const [includeSubtitles, setIncludeSubtitles] = useState<boolean>(true);
  const [includeVoiceover, setIncludeVoiceover] = useState<boolean>(true);
  const [keepOriginalAudio, setKeepOriginalAudio] = useState<boolean>(false);
  const [renderResult, setRenderResult] = useState<RenderVideoResult | null>(null);
  const [videoBust, setVideoBust] = useState<number>(Date.now());
  const [fontsList, setFontsList] = useState<FontItem[]>([]);
  const [headlineStyle, setHeadlineStyle] = useState<TextStyleConfig>({
    font_family: "Kanit",
    font_size: 66,
    text_color: "#FACC15",
    outline_color: "#000000",
    bg_color: "#000000",
    use_box: false,
    outline_width: 6,
    shadow_depth: 3,
    alignment: 8,
    margin_v: 310,
    margin_l: 70,
    margin_r: 70,
  });
  const [subtitleStyle, setSubtitleStyle] = useState<TextStyleConfig>({
    font_family: "Kanit",
    font_size: 52,
    text_color: "#FFFFFF",
    outline_color: "#000000",
    bg_color: "#000000",
    use_box: false,
    outline_width: 5,
    shadow_depth: 2,
    alignment: 2,
    margin_v: 510,
    margin_l: 70,
    margin_r: 200,
  });

  // Settings & Quota Modal state
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quotaModal, setQuotaModal] = useState<{ open: boolean; detail: string }>({
    open: false,
    detail: "",
  });
  const [pendingRetry, setPendingRetry] = useState<
    "full_phase2" | "research" | "director" | "custom_script" | "keyframes"
  >("full_phase2");

  // Manual Fallback form (when CAPTCHA blocks scraping)
  const [showFallback, setShowFallback] = useState(false);
  const [fbTitle, setFbTitle] = useState("");
  const [fbPrice, setFbPrice] = useState("");
  const [fbDesc, setFbDesc] = useState("");
  const [fbImagesText, setFbImagesText] = useState("");

  const lastSavedCustomScriptRef = useRef<string>("");
  const [undoStack, setUndoStack] = useState<StudioUndoSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<StudioUndoSnapshot[]>([]);
  const historyReadyRef = useRef<boolean>(false);
  const lastSnapshotRef = useRef<StudioUndoSnapshot | null>(null);
  const lastSnapshotJsonRef = useRef<string>("");
  const suppressHistoryRef = useRef<boolean>(false);

  const captureCurrentSnapshot = useCallback(
    (label?: string): StudioUndoSnapshot => ({
      label,
      affiliateLink,
      affiliateLinkShopee,
      affiliateLinkFb,
      affiliateSubId1,
      audioMode,
      visualPreset,
      sceneBackground,
      customScript,
      shots3: JSON.parse(JSON.stringify(shots3)),
      shotsMulti: JSON.parse(JSON.stringify(shotsMulti)),
      ttsSentences: JSON.parse(JSON.stringify(ttsSentences)),
      srtDraft,
      selectedBgm,
      bgmVolume,
      includeHeadline,
      headlinePosition,
      headlineMode,
      independentHeadlines: JSON.parse(JSON.stringify(independentHeadlines)),
      syncDurationToVoiceover,
      includeSubtitles,
      includeVoiceover,
      keepOriginalAudio,
      headlineStyle: { ...headlineStyle },
      subtitleStyle: { ...subtitleStyle },
    }),
    [
      affiliateLink,
      affiliateLinkShopee,
      affiliateLinkFb,
      affiliateSubId1,
      audioMode,
      visualPreset,
      sceneBackground,
      customScript,
      shots3,
      shotsMulti,
      ttsSentences,
      srtDraft,
      selectedBgm,
      bgmVolume,
      includeHeadline,
      headlinePosition,
      headlineMode,
      independentHeadlines,
      syncDurationToVoiceover,
      includeSubtitles,
      includeVoiceover,
      keepOriginalAudio,
      headlineStyle,
      subtitleStyle,
    ]
  );

  const serializeSnapshot = (snap: StudioUndoSnapshot): string => {
    const { label: _ignored, ...rest } = snap;
    return JSON.stringify(rest);
  };

  const pushManualUndoCheckpoint = useCallback(
    (label: string) => {
      if (!historyReadyRef.current) return;
      const snap = captureCurrentSnapshot(label);
      const serialized = serializeSnapshot(snap);
      setUndoStack((prev) => {
        const last = prev[prev.length - 1];
        if (last && serializeSnapshot(last) === serialized) {
          return prev;
        }
        return [...prev.slice(-(MAX_UNDO_HISTORY - 1)), snap];
      });
      setRedoStack([]);
      lastSnapshotRef.current = snap;
      lastSnapshotJsonRef.current = serialized;
    },
    [captureCurrentSnapshot]
  );

  const applyUndoSnapshot = useCallback(
    async (target: StudioUndoSnapshot, direction: "undo" | "redo", remainingCount: number) => {
      suppressHistoryRef.current = true;
      setAffiliateLink(target.affiliateLink);
      setAffiliateLinkShopee(target.affiliateLinkShopee);
      setAffiliateLinkFb(target.affiliateLinkFb);
      setAffiliateSubId1(target.affiliateSubId1);
      setAudioMode(target.audioMode);
      setVisualPreset(target.visualPreset);
      setSceneBackground(target.sceneBackground);
      lastSavedCustomScriptRef.current = target.customScript;
      setCustomScript(target.customScript);
      setShots3(JSON.parse(JSON.stringify(target.shots3)));
      setShotsMulti(JSON.parse(JSON.stringify(target.shotsMulti)));
      setTtsSentences(JSON.parse(JSON.stringify(target.ttsSentences)));
      setSrtDraft(target.srtDraft);
      setSelectedBgm(target.selectedBgm);
      setBgmVolume(target.bgmVolume);
      setIncludeHeadline(target.includeHeadline);
      setHeadlinePosition(target.headlinePosition);
      setHeadlineMode(target.headlineMode);
      setIndependentHeadlines(JSON.parse(JSON.stringify(target.independentHeadlines)));
      setSyncDurationToVoiceover(target.syncDurationToVoiceover);
      setIncludeSubtitles(target.includeSubtitles);
      setIncludeVoiceover(target.includeVoiceover);
      setKeepOriginalAudio(target.keepOriginalAudio);
      setHeadlineStyle({ ...target.headlineStyle });
      setSubtitleStyle({ ...target.subtitleStyle });

      lastSnapshotRef.current = target;
      lastSnapshotJsonRef.current = serializeSnapshot(target);

      const actionName = direction === "undo" ? "ย้อนกลับ (Undo)" : "ทำซ้ำ (Redo)";
      const labelPart = target.label ? ` • ${target.label}` : "";
      const remainPart =
        direction === "undo"
          ? remainingCount > 0
            ? ` (เหลืออีก ${remainingCount} ขั้น)`
            : " (ถึงจุดเริ่มต้นแล้ว)"
          : "";
      setToast(`${actionName}${labelPart}${remainPart}`);

      if (project) {
        try {
          await updateProject(project.id, {
            affiliate_link: target.affiliateLink,
            affiliate_link_shopee: target.affiliateLinkShopee,
            affiliate_link_fb: target.affiliateLinkFb,
            affiliate_sub_id_1: target.affiliateSubId1,
            audio_mode: target.audioMode,
            visual_preset: target.visualPreset,
            scene_background: target.sceneBackground,
            headline_mode: target.headlineMode,
            independent_headlines: target.independentHeadlines,
            custom_script: target.customScript,
            storyboard_3shot: target.shots3,
            storyboard_multishot: target.shotsMulti,
          });
          if (target.srtDraft.trim()) {
            await updateProjectSrt(project.id, target.srtDraft);
          }
        } catch {}
      }

      setTimeout(() => {
        suppressHistoryRef.current = false;
      }, 650);
    },
    [project]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const current = captureCurrentSnapshot();
    const target = undoStack[undoStack.length - 1];
    const nextUndo = undoStack.slice(0, -1);
    setUndoStack(nextUndo);
    setRedoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), current]);
    void applyUndoSnapshot(target, "undo", nextUndo.length);
  }, [undoStack, captureCurrentSnapshot, applyUndoSnapshot]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const current = captureCurrentSnapshot();
    const target = redoStack[redoStack.length - 1];
    const nextRedo = redoStack.slice(0, -1);
    setRedoStack(nextRedo);
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), current]);
    void applyUndoSnapshot(target, "redo", nextRedo.length);
  }, [redoStack, captureCurrentSnapshot, applyUndoSnapshot]);

  // Auto-record debounced undo snapshots whenever editable Studio state changes
  useEffect(() => {
    if (!project || loading) return;
    const snap = captureCurrentSnapshot();
    const serialized = serializeSnapshot(snap);

    if (!historyReadyRef.current) {
      historyReadyRef.current = true;
      lastSnapshotRef.current = snap;
      lastSnapshotJsonRef.current = serialized;
      return;
    }

    if (suppressHistoryRef.current) {
      lastSnapshotRef.current = snap;
      lastSnapshotJsonRef.current = serialized;
      return;
    }

    if (serialized === lastSnapshotJsonRef.current) return;

    const timer = setTimeout(() => {
      if (suppressHistoryRef.current) return;
      const prevSnap = lastSnapshotRef.current;
      if (prevSnap && serializeSnapshot(prevSnap) !== serialized) {
        setUndoStack((prev) => {
          const last = prev[prev.length - 1];
          if (last && serializeSnapshot(last) === serializeSnapshot(prevSnap)) {
            return prev;
          }
          return [...prev.slice(-(MAX_UNDO_HISTORY - 1)), prevSnap];
        });
        setRedoStack([]);
      }
      lastSnapshotRef.current = snap;
      lastSnapshotJsonRef.current = serialized;
    }, 450);

    return () => clearTimeout(timer);
  }, [project, loading, captureCurrentSnapshot]);

  // Keyboard shortcuts: Cmd/Ctrl+Z (Undo) & Cmd/Ctrl+Shift+Z (Redo) outside text inputs
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || target?.isContentEditable) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (e.key.toLowerCase() === "z" && !e.shiftKey) {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      } else if (
        (e.key.toLowerCase() === "z" && e.shiftKey) ||
        (e.key.toLowerCase() === "y" && !e.metaKey)
      ) {
        if (redoStack.length > 0) {
          e.preventDefault();
          handleRedo();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undoStack.length, redoStack.length, handleUndo, handleRedo]);

  const syncStateFromProject = useCallback((data: Project) => {
    setProject(data);
    setAffiliateLink(data.affiliate_link || "");
    setAffiliateLinkShopee(data.affiliate_link_shopee || "");
    setAffiliateLinkFb(data.affiliate_link_fb || "");
    setAffiliateSubId1(data.affiliate_sub_id_1 || "");
    setAudioMode(data.audio_mode || "auto");
    setVisualPreset(data.visual_preset || VISUAL_PRESETS[3]);
    setSceneBackground(
      data.scene_background || data.research_summary?.recommended_scene_background || ""
    );
    setSceneBgReason(data.research_summary?.recommended_scene_background_reason || null);
    setHeadlineMode(data.headline_mode === "independent" ? "independent" : "per_shot");
    setIndependentHeadlines(
      Array.isArray(data.independent_headlines) ? data.independent_headlines : []
    );
    const loadedScript = data.custom_script || "";
    lastSavedCustomScriptRef.current = loadedScript;
    setCustomScript(loadedScript);
    const list3 = Array.isArray(data.storyboard_3shot) ? data.storyboard_3shot : [];
    const listMulti = Array.isArray(data.storyboard_multishot) ? data.storyboard_multishot : [];
    setShots3(list3);
    setShotsMulti(listMulti);
    setSrtDraft(data.srt_content || "");
    if (data.status === "captcha_blocked") {
      setShowFallback(true);
    }

    // Restore sentence editor automatically if scripts/storyboards already exist on reopen
    let derivedMode: "3shot" | "multishot" | "custom" | null = null;
    let derivedSentences: TTSSentenceItem[] = [];
    if (list3.some((s) => (s.thai_script_line || "").trim())) {
      derivedMode = "3shot";
      derivedSentences = list3
        .filter((s) => (s.thai_script_line || "").trim())
        .map((s) => ({
          text: (s.thai_script_line || "").trim(),
          pause_sec: 0.3,
          shot_number: s.shot_number,
        }));
    } else if (listMulti.some((s) => (s.thai_script_line || "").trim())) {
      derivedMode = "multishot";
      derivedSentences = listMulti
        .filter((s) => (s.thai_script_line || "").trim())
        .map((s) => ({
          text: (s.thai_script_line || "").trim(),
          pause_sec: 0.3,
          shot_number: s.shot_number,
        }));
    } else if (loadedScript.trim()) {
      derivedMode = "custom";
      derivedSentences = loadedScript
        .split(/\r?\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => ({ text: line, pause_sec: 0.3, shot_number: null }));
    }

    if (derivedMode && derivedSentences.length > 0) {
      setTtsSentences((prev) => (prev.length > 0 ? prev : derivedSentences));
      setTtsScriptPreparedMode((prev) => prev || derivedMode);
    }

    if (!didAutoSelectStepRef.current) {
      didAutoSelectStepRef.current = true;
      const assetsAll = [...(data.assets || []), ...(data.product?.assets || [])];
      const hasFinal = assetsAll.some((a) => a.source_type === "final_video");
      const hasAud = Boolean(data.audio_path);
      const hasShotMed = assetsAll.some(
        (a) => a.source_type === "shot_video" || a.source_type === "generated_keyframe"
      );
      const hasBoard = list3.length > 0 || listMulti.length > 0;
      const hasRefs = assetsAll.some((a) =>
        ["gallery", "upload", "search"].includes(a.source_type)
      );
      if (hasFinal || hasAud) {
        setActiveStep(5);
      } else if (hasShotMed) {
        setActiveStep(4);
      } else if (hasBoard) {
        setActiveStep(3);
      } else if (hasRefs) {
        setActiveStep(2);
      } else {
        setActiveStep(1);
      }
    }
  }, []);

  // Debounced auto-save for Custom Script so typed edits persist across browser/PC restarts
  useEffect(() => {
    if (!project) return;
    if (customScript === lastSavedCustomScriptRef.current) return;
    const timer = setTimeout(async () => {
      try {
        await updateProject(project.id, { custom_script: customScript });
        lastSavedCustomScriptRef.current = customScript;
      } catch {}
    }, 1500);
    return () => clearTimeout(timer);
  }, [project, customScript]);

  const loadProject = useCallback(async () => {
    if (!projectId) return;
    try {
      const data = await getProject(projectId);
      syncStateFromProject(data);

      const ext = await getExtensionStatus();
      const matched = ext.captcha_blocked_jobs.find((j) => j.project_id === projectId) || null;
      setCaptchaJob(matched);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "ไม่พบโปรเจกต์");
    } finally {
      setLoading(false);
    }
  }, [projectId, syncStateFromProject]);

  useEffect(() => {
    loadProject();
    getAppSettings()
      .then((s) => {
        setAppSettings(s);
        if (s.video_budget_tier) setSelectedVideoTier(s.video_budget_tier);
      })
      .catch(() => {});
    listBgm().then(setBgmList).catch(() => {});
    listFonts().then(setFontsList).catch(() => {});
    listTtsVoices().then(setTtsVoices).catch(() => {});
    listVideoTiers().then(setVideoTiers).catch(() => {});
    getComfyuiStatus().then(setComfyStatus).catch(() => {});
  }, [loadProject]);

  // Real-time WebSocket updates for this project
  useEffect(() => {
    let closed = false;
    const ws = new WebSocket(`${WS_BASE}/ws/dashboard`);
    ws.onmessage = (evt) => {
      if (closed) return;
      try {
        const msg = JSON.parse(evt.data);
        if (msg.event === "project_quota_blocked" && msg.project?.id === projectId) {
          setPendingRetry("full_phase2");
          setQuotaModal({
            open: true,
            detail: msg.detail || msg.project?.error_message || "",
          });
        }
        if (msg.job?.project_id === projectId || msg.project?.id === projectId) {
          if (msg.event === "job_completed" && msg.job?.job_type === "FETCH_AFFILIATE_LINK_AND_GALLERY") {
            setBusyAction((prev) => (prev === "fetch_dual_links" ? null : prev));
            const gotShopee = msg.project?.affiliate_link_shopee || msg.product?.affiliate_link_shopee;
            const gotFb = msg.project?.affiliate_link_fb || msg.product?.affiliate_link_fb;
            if (gotShopee || gotFb) {
              setToast("ดึงลิงก์ Affiliate ขั้นกว่า (Shopee + FB) เรียบร้อยแล้ว");
            } else {
              const dbg = msg.offer_debug || msg.job?.result?.offer_debug;
              const extVer = dbg?.extension_version;
              const stepLog = Array.isArray(dbg?.step_log) ? dbg.step_log.join(" -> ") : "";
              const btns = Array.isArray(dbg?.visible_buttons)
                ? dbg.visible_buttons
                    .filter((b: string) => b.startsWith("BUTTON:") || b.startsWith("SPAN:"))
                    .slice(0, 10)
                    .join(", ") || dbg.visible_buttons.slice(-8).join(", ")
                : "";
              setErrorMsg(
                !extVer
                  ? "Chrome Extension ยังเป็นเวอร์ชันเก่า (ไม่ส่งข้อมูลขั้นกว่ากลับมา) — กรุณาไปที่ chrome://extensions/ แล้วกดปุ่ม Reload (↻) ที่ Extension แล้วลองดึงใหม่อีกครั้ง"
                  : `ไม่สามารถสร้างลิงก์ขั้นกว่า Shopee/FB บนหน้า Shopee Offer ได้อัตโนมัติ (Step: ${stepLog || "-"} | Buttons: ${btns || "ไม่พบปุ่ม"})`
              );
            }
          } else if (msg.event === "job_failed" && msg.job?.job_type === "FETCH_AFFILIATE_LINK_AND_GALLERY") {
            setBusyAction((prev) => (prev === "fetch_dual_links" ? null : prev));
            setErrorMsg(msg.job?.error_message || "ดึงลิงก์ Affiliate ไม่สำเร็จ");
          } else if (msg.event === "job_captcha" && msg.job?.job_type === "FETCH_AFFILIATE_LINK_AND_GALLERY") {
            setBusyAction((prev) => (prev === "fetch_dual_links" ? null : prev));
          }
          loadProject();
        }
      } catch {}
    };
    return () => {
      closed = true;
      ws.close();
    };
  }, [projectId, loadProject]);

  const sortedAssets: ProductAsset[] = useMemo(() => {
    if (!project) return [];
    const byId = new Map<number, ProductAsset>();
    for (const a of [...(project.assets || []), ...(project.product?.assets || [])]) {
      if (["gallery", "upload", "search"].includes(a.source_type) && !byId.has(a.id)) {
        byId.set(a.id, a);
      }
    }
    return Array.from(byId.values()).sort((a, b) => {
      if (a.is_hero !== b.is_hero) return a.is_hero ? -1 : 1;
      if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
      return (b.clarity_score ?? 0) - (a.clarity_score ?? 0);
    });
  }, [project]);

  async function saveSettingsQuiet(): Promise<void> {
    if (!project) return;
    await updateProject(project.id, {
      affiliate_link: affiliateLink,
      affiliate_link_shopee: affiliateLinkShopee,
      affiliate_link_fb: affiliateLinkFb,
      affiliate_sub_id_1: affiliateSubId1,
      audio_mode: audioMode,
      visual_preset: visualPreset,
      scene_background: sceneBackground,
      headline_mode: headlineMode,
      independent_headlines: independentHeadlines,
      custom_script: customScript,
      storyboard_3shot: shots3.length > 0 ? shots3 : undefined,
      storyboard_multishot: shotsMulti.length > 0 ? shotsMulti : undefined,
    });
  }

  async function handleSaveSettings() {
    if (!project) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const updated = await updateProject(project.id, {
        affiliate_link: affiliateLink,
        affiliate_link_shopee: affiliateLinkShopee,
        affiliate_link_fb: affiliateLinkFb,
        affiliate_sub_id_1: affiliateSubId1,
        audio_mode: audioMode,
        visual_preset: visualPreset,
        scene_background: sceneBackground,
        headline_mode: headlineMode,
        independent_headlines: independentHeadlines,
        custom_script: customScript,
        storyboard_3shot: shots3.length > 0 ? shots3 : undefined,
        storyboard_multishot: shotsMulti.length > 0 ? shotsMulti : undefined,
      });
      syncStateFromProject(updated);
      setToast("บันทึกการตั้งค่าและ Storyboard แล้ว");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  async function handleOpenImagesFolder() {
    if (!project) return;
    setOpeningImagesFolder(true);
    setErrorMsg(null);
    try {
      const res = await openProjectImagesFolder(project.id);
      setImagesFolderPath(res.folder_path);
      setToast(res.message || `เปิดโฟลเดอร์ ${res.folder_name} แล้ว`);
      await loadProject();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "เปิดโฟลเดอร์ไม่สำเร็จ");
    } finally {
      setOpeningImagesFolder(false);
    }
  }

  async function handleSuggestSceneBg(force = true, quiet = false, presetOverride?: string) {
    if (!project) return;
    setSuggestingSceneBg(true);
    if (!quiet) setErrorMsg(null);
    try {
      const targetPreset = presetOverride ?? visualPreset;
      await updateProject(project.id, { visual_preset: targetPreset });
      const res = await suggestSceneBackground(project.id, force);
      if (res.scene_background) {
        setSceneBackground(res.scene_background);
      }
      if (res.reason) {
        setSceneBgReason(res.reason);
      }
      if (Array.isArray(res.presets) && res.presets.length > 0) {
        setScenePresets(res.presets);
      }
      if (res.scene_background) {
        setProject((prev) =>
          prev
            ? { ...prev, visual_preset: targetPreset, scene_background: res.scene_background }
            : prev
        );
      }
      if (!quiet) {
        setToast(`AI แนะนำฉากหลัง: ${res.scene_background}`);
      }
    } catch (err) {
      if (!quiet) {
        setErrorMsg(err instanceof Error ? err.message : "แนะนำฉากหลังไม่สำเร็จ");
      }
    } finally {
      setSuggestingSceneBg(false);
    }
  }

  async function handleFetchDualLinks() {
    if (!project) return;
    setBusyAction("fetch_dual_links");
    setErrorMsg(null);
    try {
      const cleanSub1 = affiliateSubId1.replace(/[^a-zA-Z0-9]/g, "").slice(0, 40);
      const res = await fetchProjectAffiliateLinks(project.id, {
        sub_id_1: cleanSub1 || undefined,
      });
      if (res.sub_id_1) setAffiliateSubId1(res.sub_id_1);
      if (!res.extension_connected) {
        setBusyAction(null);
        setToast("ส่งคำสั่งเข้าคิวแล้ว (กรุณาเชื่อมต่อ Chrome Extension เพื่อดึงลิงก์อัตโนมัติ)");
      } else {
        setToast(
          `กำลังเปิดหน้า Shopee Offer เพื่อสร้างลิงก์ขั้นกว่า Shopee + FB (Sub_id 1: ${res.sub_id_1 || "Auto"})...`
        );
      }
    } catch (err) {
      setBusyAction(null);
      setErrorMsg(err instanceof Error ? err.message : "ไม่สามารถสั่งดึงลิงก์ขั้นกว่าได้");
    }
  }

  async function handleRunFullPhase2(forcePromptOnly = false) {
    if (!project) {
      setErrorMsg("ยังไม่พบข้อมูลโปรเจกต์ กรุณารีเฟรชหน้าเว็บ");
      return;
    }
    pushManualUndoCheckpoint("ก่อนรันวิจัย + เขียนบทอัตโนมัติ");
    setBusyAction("full_phase2");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    try {
      setProgressStep("ขั้นตอน 1/3: กำลังบันทึกการตั้งค่าโปรเจกต์...");
      await saveSettingsQuiet();
      setProgressStep(
        forcePromptOnly || appSettings?.execution_mode === "prompt_only"
          ? "ขั้นตอน 2/3: กำลังสรุปข้อมูลสินค้าจาก Shopee และเตรียมภาพอ้างอิง → ขั้นตอน 3/3: สร้างบทและ Prompt (Prompt-Only Mode)..."
          : "ขั้นตอน 2/3: กำลังรัน Gemini Research (Search Grounding) + Vision คัดแยกมุมภาพ → ขั้นตอน 3/3: สร้างบท 3-Shot & Multi-Shot..."
      );
      const updated = await runFullPhase2(project.id, forcePromptOnly);
      syncStateFromProject(updated);
      setToast("AI Research, คัดภาพ Hero และสร้าง Storyboard ทั้ง 2 แบบเสร็จสมบูรณ์!");
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("full_phase2");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Phase 2 ล้มเหลว");
      }
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  async function handleRunResearch(forcePromptOnly = false) {
    if (!project) {
      setErrorMsg("ยังไม่พบข้อมูลโปรเจกต์ กรุณารีเฟรชหน้าเว็บ");
      return;
    }
    setBusyAction("research");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    try {
      setProgressStep("ขั้นตอน 1/2: กำลังบันทึกการตั้งค่า...");
      await saveSettingsQuiet();
      setProgressStep(
        "ขั้นตอน 2/2: กำลังรัน Gemini Research + Vision คัดแยกมุมภาพสินค้า (อาจใช้เวลา 10–30 วินาที)..."
      );
      const updated = await runProjectResearch(project.id, forcePromptOnly);
      syncStateFromProject(updated);
      setToast("วิจัยสินค้าและจัดอันดับภาพสินค้าด้วย Gemini Vision สำเร็จ!");
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("research");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Research ล้มเหลว");
      }
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  async function handleRunDirector() {
    if (!project) {
      setErrorMsg("ยังไม่พบข้อมูลโปรเจกต์ กรุณารีเฟรชหน้าเว็บ");
      return;
    }
    pushManualUndoCheckpoint("ก่อนเขียนบท Storyboard ใหม่");
    setBusyAction("director");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    try {
      setProgressStep("ขั้นตอน 1/2: กำลังบันทึกโหมดเสียงและสไตล์คลิป...");
      await saveSettingsQuiet();
      setProgressStep(
        "ขั้นตอน 2/2: กำลังวิเคราะห์เสียงพากย์และเขียน Storyboard 3-Shot + Multi-Shot..."
      );
      const updated = await runProjectDirector(project.id);
      syncStateFromProject(updated);
      setToast("วิเคราะห์เสียงและสร้าง Storyboard 3-Shot + Multi-Shot สำเร็จ!");
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("director");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Director Engine ล้มเหลว");
      }
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  async function handleDraftCustomScript() {
    if (!project) {
      setErrorMsg("ยังไม่พบข้อมูลโปรเจกต์ กรุณารีเฟรชหน้าเว็บ");
      return;
    }
    pushManualUndoCheckpoint("ก่อนให้ AI ร่างบทใหม่");
    setBusyAction("draft_custom_script");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    try {
      setProgressStep("ขั้นตอน 1/2: กำลังบันทึกการตั้งค่า...");
      await saveSettingsQuiet();
      setProgressStep("ขั้นตอน 2/2: กำลังให้ Gemini เขียนบทพากย์ภาษาไทยให้...");
      const updated = await draftCustomScript(project.id, {
        style: draftScriptStyle,
        length_hint: draftScriptLength,
        notes: draftScriptNotes.trim() || undefined,
      });
      syncStateFromProject(updated);
      setToast("Gemini เขียนบทพากย์ลงช่อง Custom Script ให้แล้ว — แก้ไขคำเพิ่มเติมแล้วกด 'สร้าง Prompt และแตกฉากจากบทนี้' ได้เลย");
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("director");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "ให้ Gemini เขียนบทไม่สำเร็จ");
      }
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  async function handleCustomScriptGenerate() {
    if (!project) {
      setErrorMsg("ยังไม่พบข้อมูลโปรเจกต์ กรุณารีเฟรชหน้าเว็บ");
      return;
    }
    if (!customScript.trim()) {
      setErrorMsg("กรุณาพิมพ์หรือวางบทภาษาไทยในช่อง Custom Script ก่อนกดสร้าง Prompt");
      return;
    }
    pushManualUndoCheckpoint("ก่อนแตกฉากจาก Custom Script");
    setBusyAction("custom_script");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    try {
      setProgressStep("ขั้นตอน 1/2: กำลังบันทึกบทภาษาไทย...");
      await saveSettingsQuiet();
      setProgressStep(
        "ขั้นตอน 2/2: กำลังแตกฉากจาก Custom Script เป็น 3-Shot & Multi-Shot พร้อม Prompt..."
      );
      const updated = await generateFromCustomScript(project.id, customScript);
      syncStateFromProject(updated);
      setToast("แตกฉาก 3-Shot และ Multi-Shot พร้อม Prompt จากบทของคุณสำเร็จ!");
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("custom_script");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "สร้าง Prompt จากบทไม่สำเร็จ");
      }
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  async function handleSwitchToPromptOnly() {
    try {
      const updatedCfg = await updateAppSettings({ execution_mode: "prompt_only" });
      setAppSettings(updatedCfg);
    } catch {}
    setQuotaModal({ open: false, detail: "" });
    if (pendingRetry === "keyframes") {
      setToast("สลับเป็นโหมด Prompt-Only แล้ว — กด 'คัดลอกชุด Prompt เต็มสำหรับวางในแอป Gemini' ในแต่ละช็อตแล้วอัปโหลดภาพกลับมาได้เลย");
      return;
    }
    setToast("สลับเป็นโหมดเจนเฉพาะ Prompt (ฟรี) แล้ว กำลังดำเนินการต่อ...");
    if (pendingRetry === "research") {
      await handleRunResearch(true);
    } else if (pendingRetry === "director") {
      await handleRunDirector();
    } else if (pendingRetry === "custom_script") {
      await handleCustomScriptGenerate();
    } else {
      await handleRunFullPhase2(true);
    }
  }

  async function handleGenerateKeyframes() {
    if (!project) return;
    setBusyAction("keyframes");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    try {
      await saveSettingsQuiet();
      setProgressStep(
        `กำลังเจนภาพ 9:16 Keyframes สำหรับแผน ${
          activeBoardTab === "3shot" ? "3-Shot" : "Multi-Shot"
        } พร้อมตรวจ Vision QA...`
      );
      const updated = await generateKeyframes(project.id, activeBoardTab);
      syncStateFromProject(updated);
      setToast("เจนภาพ Keyframe 9:16 และตรวจสอบ Vision QA ครบทุกช็อตแล้ว!");
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("keyframes");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "เจนภาพ Keyframe ไม่สำเร็จ");
      }
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  async function handleRegenerateShot(shotNumber: number, qaNotes?: string | null) {
    if (!project) return;
    const key = `${activeBoardTab}-${shotNumber}`;
    setRegeneratingShotKey(key);
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    try {
      setProgressStep(`กำลัง Regenerate Shot ${shotNumber} (${activeBoardTab}) พร้อมคำแนะนำ QA...`);
      const updated = await regenerateShot(project.id, activeBoardTab, shotNumber, qaNotes || undefined);
      syncStateFromProject(updated);
      setToast(`Regenerate Shot ${shotNumber} และตรวจ Vision QA ใหม่สำเร็จ!`);
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("keyframes");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "Regenerate Shot ไม่สำเร็จ");
      }
    } finally {
      setRegeneratingShotKey(null);
      setProgressStep(null);
    }
  }

  async function executeDeleteShot(
    shotMode: "3shot" | "multishot",
    shotNumber: number,
    moveMode: "discard" | "move_next" | "move_prev"
  ) {
    if (!project) return;
    pushManualUndoCheckpoint(`ก่อนลบ Shot ${shotNumber}`);
    const key = `${shotMode}-${shotNumber}`;
    setDeletingShotKey(key);
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    try {
      await saveSettingsQuiet();
      const updated = await deleteProjectShot(project.id, shotMode, shotNumber, moveMode);
      setDeleteShotModal(null);
      // Reset prepared TTS sentences so syncStateFromProject re-syncs cleanly from updated shots
      setTtsSentences([]);
      setTtsScriptPreparedMode(null);
      syncStateFromProject(updated);
      setToast(
        moveMode === "move_next"
          ? `ลบ Shot ${shotNumber} และย้ายข้อความ/บทพากย์ไปแทรกใน Shot ถัดไปแล้ว`
          : moveMode === "move_prev"
          ? `ลบ Shot ${shotNumber} และย้ายข้อความ/บทพากย์ไปต่อท้าย Shot ก่อนหน้าแล้ว`
          : `ลบ Shot ${shotNumber} เรียบร้อยแล้ว`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "ลบ Shot ไม่สำเร็จ");
    } finally {
      setDeletingShotKey(null);
    }
  }

  function handleRequestDeleteShot(shot: StoryboardShot, idx: number) {
    const board = activeBoardTab === "3shot" ? shots3 : shotsMulti;
    const hasScript = Boolean((shot.thai_script_line || "").trim());
    const hasOnScreenText = Boolean((shot.on_screen_text_th || "").trim());
    const nextShot = idx + 1 < board.length ? board[idx + 1] : null;
    const prevShot = idx - 1 >= 0 ? board[idx - 1] : null;

    if (!hasScript && !hasOnScreenText) {
      void executeDeleteShot(activeBoardTab, shot.shot_number, "discard");
      return;
    }

    setDeleteShotModal({
      shotMode: activeBoardTab,
      shot,
      index: idx,
      total: board.length,
      nextShotNumber: nextShot ? nextShot.shot_number : null,
      prevShotNumber: prevShot ? prevShot.shot_number : null,
      hasScript,
      hasOnScreenText,
    });
  }

  async function handleGenerateShotVideos() {
    if (!project) return;
    setBusyAction("generate_videos");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    const tierObj = videoTiers.find((t) => t.id === selectedVideoTier);
    const isLocalComfy = selectedVideoTier.startsWith("comfyui_");
    try {
      await saveSettingsQuiet();
      setProgressStep(
        isLocalComfy
          ? `กำลังเปิด Pinokio ComfyUI (ถ้ายังไม่เปิด) และรัน Workflow Wan 2.1 I2V สำหรับ ${
              activeBoardTab === "3shot" ? "3-Shot" : "Multi-Shot"
            } (อาจใช้เวลา 1–3 นาที/ช็อต บนการ์ดจอเครื่อง)...`
          : `กำลังเจนคลิปวิดีโอ AI (${tierObj?.label || selectedVideoTier}) สำหรับแผน ${
              activeBoardTab === "3shot" ? "3-Shot" : "Multi-Shot"
            } (อาจใช้เวลา 30–120 วินาที/ช็อต)...`
      );
      const updated = await generateShotVideos(project.id, {
        shot_mode: activeBoardTab,
        budget_tier: selectedVideoTier,
        scope: videoGenScope,
      });
      syncStateFromProject(updated);
      setVideoBust(Date.now());
      if (isLocalComfy) {
        getComfyuiStatus().then(setComfyStatus).catch(() => {});
      }
      setToast("เจนคลิปภาพเคลื่อนไหว AI และบันทึกเข้าแต่ละ Shot เรียบร้อยแล้ว!");
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("keyframes");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "เจนคลิปวิดีโอ AI ไม่สำเร็จ");
      }
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  async function handleGenerateSingleShotVideo(shotNumber: number) {
    if (!project) return;
    const key = `${activeBoardTab}-${shotNumber}`;
    setGeneratingVideoShotKey(key);
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    const tierObj = videoTiers.find((t) => t.id === selectedVideoTier);
    const isLocalComfy = selectedVideoTier.startsWith("comfyui_");
    try {
      await saveSettingsQuiet();
      setProgressStep(
        isLocalComfy
          ? `กำลังเปิด Pinokio ComfyUI และรัน Wan 2.1 I2V สำหรับ ${activeBoardTab} Shot ${shotNumber}...`
          : `กำลังเจนคลิปวิดีโอ AI สำหรับ ${activeBoardTab} Shot ${shotNumber} (${
              tierObj?.label || selectedVideoTier
            })...`
      );
      const updated = await generateSingleShotVideo(project.id, activeBoardTab, shotNumber, {
        budget_tier: selectedVideoTier,
      });
      syncStateFromProject(updated);
      setShotPreviewMode((prev) => ({ ...prev, [key]: "video" }));
      setVideoBust(Date.now());
      if (isLocalComfy) {
        getComfyuiStatus().then(setComfyStatus).catch(() => {});
      }
      setToast(`เจนคลิป AI สำหรับ ${activeBoardTab} Shot ${shotNumber} สำเร็จ!`);
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("keyframes");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "เจนคลิป AI ช็อตนี้ไม่สำเร็จ");
      }
    } finally {
      setGeneratingVideoShotKey(null);
      setProgressStep(null);
    }
  }

  async function handlePrepareTTSScript() {
    if (!project) return;
    setBusyAction("prepare_tts");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    setTtsNotice(null);
    try {
      await saveSettingsQuiet();
      const res = await prepareTtsScript(project.id, ttsMode);
      setTtsSentences(res.sentences || []);
      setTtsScriptPreparedMode(res.shot_mode);
      setToast(`ดึงบทพากย์เป็นประโยคเรียบร้อย (${res.sentences.length} ประโยค) — แก้ไขการเว้นวรรคแล้วกดสร้างเสียงได้เลย`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "ดึงบทพากย์ไม่สำเร็จ");
    } finally {
      setBusyAction(null);
    }
  }

  function updateTtsSentence(idx: number, patch: Partial<TTSSentenceItem>) {
    setTtsSentences((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    );
  }

  function addTtsSentenceAfter(idx: number) {
    setTtsSentences((prev) => {
      const next = [...prev];
      next.splice(idx + 1, 0, {
        text: "",
        pause_sec: 0.3,
        shot_number: prev[idx]?.shot_number ?? null,
      });
      return next;
    });
  }

  function removeTtsSentence(idx: number) {
    pushManualUndoCheckpoint(`ก่อนลบประโยคที่ ${idx + 1}`);
    setTtsSentences((prev) => prev.filter((_, i) => i !== idx));
  }

  function mergeTtsSentenceWithNext(idx: number) {
    pushManualUndoCheckpoint(`ก่อนรวมประโยคที่ ${idx + 1}-${idx + 2}`);
    setTtsSentences((prev) => {
      if (idx < 0 || idx >= prev.length - 1) return prev;
      const curr = prev[idx];
      const nxt = prev[idx + 1];
      const mergedText = [curr.text.trim(), nxt.text.trim()].filter(Boolean).join(" ");
      const next = [...prev];
      next.splice(idx, 2, {
        ...curr,
        text: mergedText,
        pause_sec: nxt.pause_sec,
      });
      return next;
    });
  }

  async function handleGenerateTTS() {
    if (!project) return;
    const validSentences = ttsSentences
      .map((s) => ({ ...s, text: s.text.trim() }))
      .filter((s) => s.text.length > 0);
    if (validSentences.length === 0) {
      setErrorMsg("กรุณากด '1. ดึงบทพากย์มาแก้ไขเป็นประโยคๆ' ก่อน (หรือตรวจสอบว่ามีข้อความอย่างน้อย 1 ประโยค)");
      return;
    }

    setBusyAction("tts");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    setTtsNotice(null);
    try {
      await saveSettingsQuiet();
      setProgressStep(`กำลังสังเคราะห์เสียงพากย์ ${validSentences.length} ประโยค และสร้างซับไตเติ้ล .srt...`);
      const updated = await generateTTS(project.id, {
        shot_mode: ttsMode,
        voice: ttsVoice,
        rate: ttsRate,
        sentences: validSentences,
      });
      syncStateFromProject(updated);
      setAudioBust(Date.now());
      if (updated.tts_notice) {
        setTtsNotice(updated.tts_notice);
      }
      setToast("สร้างเสียงพากย์ไทย (.mp3) และซับไตเติ้ล (.srt UTF-8 BOM) เรียบร้อยแล้ว!");
    } catch (err) {
      if (err instanceof QuotaError) {
        setPendingRetry("director");
        setQuotaModal({ open: true, detail: err.message });
      } else {
        setErrorMsg(err instanceof Error ? err.message : "สร้างเสียงพากย์ไม่สำเร็จ");
      }
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  async function handleSaveSrt() {
    if (!project) return;
    setBusyAction("save_srt");
    setErrorMsg(null);
    try {
      const updated = await updateProjectSrt(project.id, srtDraft);
      syncStateFromProject(updated);
      setToast("บันทึกไฟล์ซับไตเติ้ล .srt (UTF-8 with BOM) เรียบร้อยแล้ว");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "บันทึก .srt ไม่สำเร็จ");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExportPack() {
    if (!project) return;
    setBusyAction("export");
    setHideProjectError(true);
    setErrorMsg(null);
    try {
      await saveSettingsQuiet();
      setProgressStep("กำลังรวบรวมภาพ ไฟล์เสียง ซับไตเติ้ล และ Production Sheet ลงโฟลเดอร์ Export + .zip...");
      const res = await exportProjectPack(project.id);
      setExportResult(res);
      await loadProject();
      setToast(`Export โฟลเดอร์งาน "${res.pack_name}" สำเร็จ (${res.files.length} ไฟล์)`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Export โฟลเดอร์งานไม่สำเร็จ");
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  async function handleUploadShotVideo(
    shotMode: "3shot" | "multishot",
    shotNumber: number,
    file?: File
  ) {
    if (!file || !project) return;
    const key = `${shotMode}-${shotNumber}`;
    setUploadingVideoKey(key);
    setErrorMsg(null);
    try {
      await uploadShotVideo(project.id, shotMode, shotNumber, file);
      setShotPreviewMode((prev) => ({ ...prev, [key]: "video" }));
      setVideoBust(Date.now());
      setToast(`อัปโหลดคลิปวิดีโอ ${shotMode} Shot ${shotNumber} เรียบร้อยแล้ว`);
      await loadProject();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "อัปโหลดคลิปวิดีโอไม่สำเร็จ");
    } finally {
      setUploadingVideoKey(null);
    }
  }

  async function handleUploadBgm(file?: File) {
    if (!file) return;
    setBusyAction("upload_bgm");
    setErrorMsg(null);
    try {
      const item = await uploadBgm(file);
      const list = await listBgm();
      setBgmList(list);
      setSelectedBgm(item.filename);
      setToast(`อัปโหลดเพลงประกอบ "${item.filename}" เข้าคลัง BGM แล้ว`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "อัปโหลดเพลง BGM ไม่สำเร็จ");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteBgm(filename: string) {
    try {
      await deleteBgm(filename);
      const list = await listBgm();
      setBgmList(list);
      if (selectedBgm === filename) setSelectedBgm("");
      setToast(`ลบเพลง "${filename}" ออกจากคลังแล้ว`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "ลบเพลง BGM ไม่สำเร็จ");
    }
  }

  function handleToggleIncludeVoiceover(checked: boolean) {
    setIncludeVoiceover(checked);
    // Auto-adjust recommended default BGM level (18% with voiceover, 45% without)
    setBgmVolume(checked ? 0.18 : 0.45);
  }

  async function handleRenderVideo() {
    if (!project) return;
    setBusyAction("render_video");
    setHideProjectError(true);
    setErrorMsg(null);
    setToast(null);
    try {
      await saveSettingsQuiet();
      setProgressStep(
        `กำลังตัดต่อและรวมคลิป 9:16 (FFmpeg + ASS ภาษาไทย) สำหรับแผน ${
          activeBoardTab === "3shot" ? "3-Shot" : "Multi-Shot"
        } โปรดรอสักครู่...`
      );
      const res = await renderProjectVideo(project.id, {
        shot_mode: activeBoardTab,
        bgm_filename: selectedBgm || null,
        bgm_volume: bgmVolume,
        include_headline: includeHeadline,
        headline_position: headlinePosition,
        headline_mode: headlineMode,
        independent_headlines: independentHeadlines.filter((h) => h.text.trim().length > 0),
        sync_duration_to_voiceover: syncDurationToVoiceover,
        include_subtitles: includeSubtitles,
        include_voiceover: includeVoiceover,
        keep_original_audio: keepOriginalAudio,
        original_audio_volume: 0.25,
        headline_style: headlineStyle,
        subtitle_style: subtitleStyle,
      });
      setRenderResult(res);
      setVideoBust(Date.now());
      await loadProject();
      setToast(
        `Render คลิป ${res.filename || activeBoardTab} สำเร็จ! (${res.duration_sec} วิ • ${(
          res.file_size_bytes /
          (1024 * 1024)
        ).toFixed(2)} MB)`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "ตัดต่อวิดีโอไม่สำเร็จ");
    } finally {
      setBusyAction(null);
      setProgressStep(null);
    }
  }

  function handleSeedHeadlinesFromShots() {
    const src = activeShots
      .map((s) => (s.on_screen_text_th || "").trim())
      .filter(Boolean)
      .map((text) => ({ text, duration_sec: null }));
    if (src.length === 0) {
      setToast("ยังไม่มีคำพาดหัวใน Shot ที่จะดึงมา");
      return;
    }
    setIndependentHeadlines(src);
    setHeadlineMode("independent");
    setToast(`ดึงคำพาดหัว ${src.length} ข้อความมาเป็นชุดเปลี่ยนอิสระแล้ว`);
  }

  function handleSeedHeadlinesFromScript() {
    const rawLines = (
      ttsSentences.length > 0
        ? ttsSentences.map((s) => s.text)
        : customScript.split(/\r?\n+/)
    )
      .map((t) => t.trim())
      .filter(Boolean);
    if (rawLines.length === 0) {
      setToast("กรุณาใส่บทพากย์หรือประโยคพากย์ก่อนดึงมาสร้างคำพาดหัว");
      return;
    }
    setIndependentHeadlines(rawLines.map((text) => ({ text, duration_sec: null })));
    setHeadlineMode("independent");
    setToast(`สร้างชุดคำพาดหัวอิสระ ${rawLines.length} ช่วงจากบทพูดแล้ว`);
  }

  async function handleCollapseToOneTake() {
    if (!project || activeShots.length <= 1) return;
    pushManualUndoCheckpoint("ก่อนรวมเหลือ 1 ช็อต (One-Take)");
    const collectedHeadlines = activeShots
      .map((s) => (s.on_screen_text_th || "").trim())
      .filter(Boolean)
      .map((text) => ({ text, duration_sec: null }));
    const combinedScript = activeShots
      .map((s) => (s.thai_script_line || "").trim())
      .filter(Boolean)
      .join("\n");
    const totalDur = Math.max(
      4,
      Math.round(activeShots.reduce((acc, s) => acc + Math.max(1, s.duration_sec || 3.5), 0))
    );

    const firstShot = {
      ...activeShots[0],
      shot_number: 1,
      shot_role: "One-Take Full Clip",
      duration_sec: totalDur,
      thai_script_line: combinedScript || activeShots[0].thai_script_line || "",
    };

    const nextShots3 = activeBoardTab === "3shot" ? [firstShot] : shots3;
    const nextShotsMulti = activeBoardTab === "multishot" ? [firstShot] : shotsMulti;
    const nextScript = customScript.trim() ? customScript : combinedScript;
    const nextIndep =
      independentHeadlines.length > 0 ? independentHeadlines : collectedHeadlines;

    if (activeBoardTab === "3shot") setShots3([firstShot]);
    else setShotsMulti([firstShot]);
    if (nextScript && !customScript.trim()) setCustomScript(nextScript);
    if (nextIndep.length > 0) setIndependentHeadlines(nextIndep);
    setHeadlineMode("independent");
    setTtsMode("custom");

    try {
      const updated = await updateProject(project.id, {
        custom_script: nextScript,
        headline_mode: "independent",
        independent_headlines: nextIndep,
        storyboard_3shot: nextShots3.length > 0 ? nextShots3 : undefined,
        storyboard_multishot: nextShotsMulti.length > 0 ? nextShotsMulti : undefined,
      });
      syncStateFromProject(updated);
      setToast("รวมเหลือ 1 Shot (One-Take) พร้อมย้ายคำพาดหัวเป็นชุดเปลี่ยนอิสระแล้ว!");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "รวมช็อตไม่สำเร็จ");
    }
  }

  function formatSrtTime(sec: number): string {
    const msTotal = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(msTotal / 3600000);
    const m = Math.floor((msTotal % 3600000) / 60000);
    const s = Math.floor((msTotal % 60000) / 1000);
    const ms = msTotal % 1000;
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
  }

  async function handleGenerateTimedSrtWithoutAudio() {
    const lines = (
      ttsSentences.length > 0
        ? ttsSentences.map((s) => s.text)
        : customScript.trim()
        ? customScript.split(/\r?\n+/)
        : independentHeadlines.map((h) => h.text)
    )
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      setErrorMsg("ยังไม่มีข้อความ — กรุณาพิมพ์ประโยคในบทพากย์หรือ Custom Script ก่อนสร้าง .srt");
      return;
    }

    const totalDur = Math.max(
      lines.length * 2.0,
      activeShots.reduce((acc, s) => acc + Math.max(1, s.duration_sec || 3.5), 0) || 12
    );
    const slice = totalDur / lines.length;
    const blocks = lines.map((line, i) => {
      const t0 = formatSrtTime(i * slice);
      const t1 = formatSrtTime((i + 1) * slice);
      return `${i + 1}\n${t0} --> ${t1}\n${line}\n`;
    });
    const newSrt = blocks.join("\n");
    setSrtDraft(newSrt);
    if (project) {
      try {
        const updated = await updateProjectSrt(project.id, newSrt);
        syncStateFromProject(updated);
      } catch {}
    }
    setToast(`สร้างซับ .srt อัตโนมัติ ${lines.length} ช่วง (เฉลี่ยช่วงละ ${slice.toFixed(1)} วิ) เรียบร้อยแล้ว`);
  }

  function getRefFilenames(): string[] {
    const pinned = sortedAssets.filter((a) => a.is_pinned);
    const refs = pinned.length > 0 ? pinned : sortedAssets.slice(0, 3);
    return refs.map((a, i) => {
      const raw = a.local_path || a.public_url || a.source_url || `ref_${i + 1}.jpg`;
      const base = raw.split(/[/\\]/).pop() || `ref_${i + 1}.jpg`;
      return `${a.is_hero ? "[HERO #1] " : ""}01_product_refs/${base}`;
    });
  }

  function buildGeminiPromptBundle(shot: StoryboardShot): string {
    const refFiles = getRefFilenames();
    const refsText =
      refFiles.length > 0
        ? refFiles.join("\n  - ")
        : "01_product_refs/ (แนบภาพมุมตรงหลักของสินค้าที่ปักหมุดไว้)";

    const isMirrorSelfie = visualPreset.toLowerCase().includes("mirror selfie");
    if (isMirrorSelfie) {
      const bgLine = sceneBackground.trim()
        ? `ฉากหลังที่เลือก: ${sceneBackground.trim()} แสงธรรมชาติ บรรยากาศสมจริง ไม่จัดฉากจนเกินไป`
        : "เลือกฉากที่เหมาะกับสไตล์สินค้า แสงธรรมชาติ บรรยากาศสมจริง ไม่จัดฉากจนเกินไป";

      return [
        "=== GEMINI MIRROR SELFIE FASHION PROMPT (9:16 VERTICAL) ===",
        `Shot ${shot.shot_number} (${shot.shot_role}) • Duration: ${shot.duration_sec}s`,
        "",
        "1) แนบไฟล์ภาพสินค้าเสื้อผ้าอ้างอิงจากโฟลเดอร์ 01_product_refs/ คู่กับ Prompt นี้:",
        `  - ${refsText}`,
        "",
        "2) Prompt สำหรับวางในแอป Gemini (สร้างภาพ):",
        "สร้างภาพถ่ายแฟชั่นสมจริงแนว Mirror Selfie โดยอ้างอิงเสื้อผ้าจากภาพสินค้าที่แนบมา",
        "รักษาสี รูปทรง ลวดลาย เนื้อผ้า กระดุม กระเป๋า และรายละเอียดสินค้าให้ตรงกับต้นฉบับ",
        "ออกแบบการแมตช์เสื้อผ้า รองเท้า เครื่องประดับ และทรงผมใหม่ให้ดูทันสมัย เหมาะกับสินค้า ไม่เลียนแบบการแต่งตัวหรือฉากหลังของร้านค้า",
        "ใช้นางแบบหรือนายแบบ (เพศและอายุให้ดูตามประเภทเสื้อผ้า) ยืนถ่ายเซลฟี่หน้ากระจก ถือโทรศัพท์บังใบหน้าโดยไม่บังรายละเอียดสำคัญของเสื้อผ้า",
        bgLine,
        "จัดองค์ประกอบให้เห็นนางแบบเต็มตัวและรองเท้าครบ มีพื้นที่สำหรับขยับตัวเล็กน้อย ภาพสะท้อนและสัดส่วนร่างกายสมจริง",
        "สร้างภาพทันทีจำนวน 1 ภาพ แนวตั้ง 9:16 ไม่มีข้อความ ไม่มีลายน้ำ",
        "",
        `รายละเอียดช็อตนี้ (Scene & Pose): ${shot.image_prompt_en}`,
        shot.video_motion_prompt_en
          ? `แนวทางเคลื่อนไหวสำหรับเจนคลิป (Video Motion): ${shot.video_motion_prompt_en}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
    }

    return [
      "=== GEMINI IMAGE GENERATION BUNDLE (9:16 VERTICAL) ===",
      `Shot ${shot.shot_number} (${shot.shot_role}) • Duration: ${shot.duration_sec}s`,
      "",
      "1) แนบไฟล์ภาพสินค้าอ้างอิงจากโฟลเดอร์ 01_product_refs/ คู่กับ Prompt นี้:",
      `  - ${refsText}`,
      "",
      "2) Prompt สำหรับวางในแอป Gemini:",
      "Generate a photorealistic 9:16 vertical commercial image using the attached reference product photo(s).",
      "CRITICAL FIDELITY RULE: Preserve exact product shape, proportions, color, logo, typography, and label text from the attached reference images without distortion, warping, or hallucinated characters.",
      "SAFE ZONE RULE: Frame the main product clearly inside the center / upper-middle 9:16 Safe Zone, keeping the bottom 22% clear for Thai subtitles and the right 15% edge clear for TikTok/Reels icons.",
      "",
      `Scene & Composition Prompt: ${shot.image_prompt_en}`,
      shot.on_screen_text_th
        ? `Context (On-screen Thai text to leave room for, do NOT bake distorted text): "${shot.on_screen_text_th}"`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  async function handleUploadShotImage(
    shotMode: "3shot" | "multishot",
    shotNumber: number,
    file?: File
  ) {
    if (!file || !project) return;
    const key = `${shotMode}-${shotNumber}`;
    setUploadingShotKey(key);
    setErrorMsg(null);
    try {
      await uploadShotKeyframe(project.id, shotMode, shotNumber, file);
      setToast(`อัปโหลดภาพสำหรับ ${shotMode} Shot ${shotNumber} เรียบร้อยแล้ว`);
      await loadProject();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "อัปโหลดภาพช็อตไม่สำเร็จ");
    } finally {
      setUploadingShotKey(null);
    }
  }

  async function handleTogglePin(asset: ProductAsset) {
    try {
      await toggleAssetPin(asset.id, !asset.is_pinned);
      await loadProject();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "อัปเดตหมุดไม่สำเร็จ");
    }
  }

  async function handleSetHero(asset: ProductAsset) {
    try {
      await setHeroAsset(asset.id);
      setToast("ตั้งภาพนี้เป็น Front Hero Shot อันดับ 1 แล้ว");
      await loadProject();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "ตั้ง Hero Shot ไม่สำเร็จ");
    }
  }

  async function handleUploadImage(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0 || !project) return;
    setErrorMsg(null);
    setBusyAction("upload");
    try {
      await uploadReferenceAssetsBatch(project.id, files);
      setToast(`อัปโหลดภาพอ้างอิงเพิ่ม ${files.length} รูปเรียบร้อยแล้ว`);
      await loadProject();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "อัปโหลดไม่สำเร็จ");
    } finally {
      setBusyAction(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleManualFallbackSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
    setSaving(true);
    try {
      const urls = fbImagesText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await submitManualFallback(project.id, {
        affiliate_link: affiliateLink || project.affiliate_link || undefined,
        title: fbTitle || undefined,
        price: fbPrice ? parseFloat(fbPrice) : undefined,
        description: fbDesc || undefined,
        gallery_images: urls,
      });
      syncStateFromProject(updated);
      setShowFallback(false);
      setToast("อัปเดตข้อมูลสินค้าแบบ Manual สำเร็จ");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setSaving(false);
    }
  }

  async function handleResumeCaptcha() {
    if (!captchaJob) return;
    try {
      await resumeCaptchaJob(captchaJob.job_id);
      setToast("ส่งคำสั่ง Resume ไปยัง Chrome Extension แล้ว...");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Resume ไม่สำเร็จ");
    }
  }

  function updateShotField(
    mode: "3shot" | "multishot",
    index: number,
    field: keyof StoryboardShot,
    value: string | number
  ) {
    const setter = mode === "3shot" ? setShots3 : setShotsMulti;
    setter((prev) =>
      prev.map((s, idx) => (idx === index ? { ...s, [field]: value } : s))
    );
  }

  function copyText(text: string, label: string) {
    navigator.clipboard.writeText(text);
    setToast(`คัดลอก ${label} แล้ว`);
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#070b14] text-slate-400">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> กำลังโหลด Production Studio...
      </div>
    );
  }

  if (!project) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#070b14] text-slate-300">
        <p>ไม่พบโปรเจกต์ที่ต้องการ</p>
        <Link href="/" className="text-sm text-orange-400 underline">
          กลับหน้า Dashboard
        </Link>
      </div>
    );
  }

  const product = project.product;
  const research = project.research_summary;
  const activeShots = activeBoardTab === "3shot" ? shots3 : shotsMulti;
  const isPipelineBusy =
    busyAction !== null ||
    project.status === "researching" ||
    project.status === "scripting";

  // 5-Step Guided Workflow status computation
  const hasAffiliateLinks = Boolean(
    affiliateLinkShopee.trim() || affiliateLinkFb.trim() || affiliateLink.trim()
  );
  const step1Done = sortedAssets.length > 0 || hasAffiliateLinks;
  const hasStoryboard = shots3.length > 0 || shotsMulti.length > 0;
  const step2Done = hasStoryboard;
  const activeShotMediaCount = activeShots.filter((shot) =>
    project.assets.some(
      (a) =>
        (a.source_type === "shot_video" || a.source_type === "generated_keyframe") &&
        a.shot_mode === activeBoardTab &&
        a.shot_number === shot.shot_number
    )
  ).length;
  const step3Done = activeShots.length > 0 && activeShotMediaCount >= activeShots.length;
  const isNoVoiceoverMode =
    audioMode === "no_voiceover" ||
    (audioMode === "auto" && project.voiceover_recommendation === "no_voiceover");
  const hasAudioFile = Boolean(project.audio_path);
  const step4Done = hasAudioFile || isNoVoiceoverMode;
  const hasFinalRenderedVideo = Boolean(
    project.assets.some(
      (a) => a.source_type === "final_video" && a.shot_mode === activeBoardTab
    ) ||
      (renderResult && renderResult.shot_mode === activeBoardTab)
  );
  const step5Done = hasFinalRenderedVideo;

  const studioSteps: StudioStepMeta[] = [
    {
      id: 1,
      shortTitle: "สินค้า & ลิงก์",
      title: "ขั้นที่ 1: เตรียมข้อมูลสินค้า, ลิงก์ Affiliate & ภาพอ้างอิง",
      subtitle: "ตรวจลิงก์ Shopee/FB และคัดปักหมุดภาพสินค้าที่คลีนที่สุด (ตั้ง Hero #1)",
      done: step1Done,
      badge:
        sortedAssets.length > 0
          ? `${sortedAssets.length} รูป${hasAffiliateLinks ? " • มีลิงก์" : ""}`
          : hasAffiliateLinks
          ? "มีลิงก์แล้ว • รอรูป"
          : "รอดึงรูป / ลิงก์",
    },
    {
      id: 2,
      shortTitle: "วิจัย & เขียนบท",
      title: "ขั้นที่ 2: วิจัยสินค้า, เลือกโหมดเสียง & เขียนบท",
      subtitle: "เลือกโหมดเสียง/สไตล์ แล้วกดรันอัตโนมัติ 1 คลิก หรือพิมพ์บทเอง",
      done: step2Done,
      badge: hasStoryboard
        ? `พร้อม ${shots3.length}+${shotsMulti.length} ช็อต`
        : research
        ? "วิจัยแล้ว • รอเขียนบท"
        : "ยังไม่ได้เขียนบท",
    },
    {
      id: 3,
      shortTitle: "ภาพ & คลิปช็อต",
      title: "ขั้นที่ 3: ทำภาพ Keyframe & คลิปวิดีโอแต่ละช็อต",
      subtitle: "ก๊อป Prompt ไปเจนเอง, อัปโหลดภาพ/คลิป หรือสั่งเจนด้วย ComfyUI / AI Video",
      done: step3Done,
      badge:
        activeShots.length > 0
          ? `มีสื่อ ${activeShotMediaCount}/${activeShots.length} ช็อต`
          : "รอสร้างบทก่อน",
    },
    {
      id: 4,
      shortTitle: "เสียงพากย์ & ซับ",
      title: "ขั้นที่ 4: สร้างเสียงพากย์ไทย (.mp3) & ซับไตเติ้ล (.srt)",
      subtitle: "ดึงบทมาตรวจเว้นวรรคทีละประโยค เลือกเสียงพากย์ แล้วกดสร้างไฟล์เสียง + ซับ",
      done: step4Done,
      badge: hasAudioFile
        ? "มีเสียง + ซับแล้ว"
        : isNoVoiceoverMode
        ? "โหมดไม่ใช้พากย์"
        : "ยังไม่มีเสียงพากย์",
    },
    {
      id: 5,
      shortTitle: "ตัดต่อ & โพสต์",
      title: "ขั้นที่ 5: ตัดต่อรวมคลิป 9:16 & ดาวน์โหลดพร้อมโพสต์",
      subtitle: "แต่งฟอนต์พาดหัว/ซับ เลือกเพลง BGM กด Render MP4 แล้วโหลดคลิป + ก๊อปลิงก์",
      done: step5Done,
      badge: hasFinalRenderedVideo ? "พร้อมดาวน์โหลด MP4" : "รอ Render คลิป",
    },
  ];

  let recommendedStep: StudioStepId = 1;
  let recommendedText = "ตรวจลิงก์ Affiliate และอัปโหลดหรือปักหมุดภาพสินค้าอ้างอิง";
  if (!step1Done) {
    recommendedStep = 1;
    recommendedText = "ดึงลิงก์ Affiliate (Shopee + FB) และเตรียมภาพสินค้าอ้างอิงก่อน";
  } else if (!step2Done) {
    recommendedStep = 2;
    recommendedText = "กดปุ่ม 'รันวิจัย + เขียนบท & แตกฉากอัตโนมัติ' (หรือพิมพ์บทเอง)";
  } else if (!step3Done) {
    recommendedStep = 3;
    recommendedText = `ใส่ภาพ Keyframe หรือคลิปวิดีโอให้ครบแต่ละช็อต (ตอนนี้มี ${activeShotMediaCount}/${activeShots.length} ช็อต)`;
  } else if (!step4Done) {
    recommendedStep = 4;
    recommendedText = "กดดึงบทพากย์มาตรวจเว้นวรรค แล้วกดสร้างเสียงพากย์ไทย + ซับ .srt";
  } else if (!step5Done) {
    recommendedStep = 5;
    recommendedText = "ปรับฟอนต์พาดหัว/ซับ + เลือกเพลง BGM แล้วกด Render คลิป 9:16 MP4";
  } else {
    recommendedStep = 5;
    recommendedText = "คลิปเสร็จพร้อมโพสต์แล้ว! ดาวน์โหลดไฟล์ MP4 และคัดลอกลิงก์ Shopee / FB ได้เลย";
  }

  function goToStep(step: StudioStepId) {
    setActiveStep(step);
    if (viewAllSteps) {
      const el = document.getElementById(`studio-step-${step}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  const showStep = (step: StudioStepId) => viewAllSteps || activeStep === step;

  const statusThaiMap: Record<string, string> = {
    draft: "ฉบับร่าง",
    scraping: "กำลังดึงข้อมูลสินค้า...",
    captcha_blocked: "ติด CAPTCHA",
    ready_for_script: "พร้อมทำงาน",
    researching: "กำลังวิจัยสินค้า...",
    scripting: "กำลังเขียนบท...",
    rendering: "กำลังตัดต่อวิดีโอ...",
    completed: "เสร็จสมบูรณ์",
    error: "มีข้อผิดพลาด",
  };

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100">
      {/* Top Studio Header (Clean & Focused) */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#0b1120]/95 px-6 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> หน้าหลัก
            </Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="max-w-lg truncate text-sm font-bold text-white sm:text-base">
                  {project.name}
                </h1>
                <span className="shrink-0 rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-medium text-orange-300">
                  {statusThaiMap[project.status] || project.status}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Project #{project.id} • {project.entry_mode === "manual_link" ? "วางลิงก์เอง" : "จาก Shopee Offer"} • แผนที่ดูอยู่:{" "}
                <strong className="text-slate-200">{activeBoardTab === "3shot" ? "3-Shot" : "Multi-Shot"}</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Undo / Redo Buttons */}
            <div className="inline-flex items-center overflow-hidden rounded-xl border border-slate-700 bg-slate-900">
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                title={
                  undoStack.length > 0
                    ? `ย้อนกลับ (⌘Z / Ctrl+Z)${
                        undoStack[undoStack.length - 1]?.label
                          ? ` — ${undoStack[undoStack.length - 1].label}`
                          : ""
                      }`
                    : "ยังไม่มีประวัติให้ย้อนกลับ (⌘Z)"
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800 hover:text-orange-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>ย้อนกลับ</span>
                {undoStack.length > 0 && (
                  <span className="rounded-full bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-bold text-orange-300">
                    {undoStack.length}
                  </span>
                )}
              </button>
              <div className="h-4 w-px bg-slate-700" />
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                title={
                  redoStack.length > 0
                    ? `ทำซ้ำ (⌘⇧Z / Ctrl+Shift+Z) — เหลือ ${redoStack.length} ขั้น`
                    : "ยังไม่มีรายการทำซ้ำ (⌘⇧Z)"
                }
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-800 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Redo2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">ทำซ้ำ</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:border-orange-500/50 hover:text-orange-300"
            >
              <Settings className="h-3.5 w-3.5 text-orange-400" />
              ตั้งค่า API
              {appSettings && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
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

            <button
              onClick={handleSaveSettings}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-600/50 bg-emerald-600/20 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-600/30 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              บันทึกงาน
            </button>
          </div>
        </div>
      </header>

      {/* 5-Step Guided Sticky Stepper */}
      <StudioStepper
        steps={studioSteps}
        activeStep={activeStep}
        viewAll={viewAllSteps}
        recommendedStep={recommendedStep}
        recommendedText={recommendedText}
        onSelectStep={goToStep}
        onToggleViewAll={() => setViewAllSteps((v) => !v)}
      />

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        {/* Notifications & Errors (Sticky HUD so always visible regardless of scroll position) */}
        {(toast || errorMsg || (!hideProjectError && project.error_message) || progressStep || project.status === "researching" || project.status === "scripting") && (
          <div className="sticky top-[168px] z-20 space-y-2">
            {(progressStep || project.status === "researching" || project.status === "scripting") && (
              <div className="flex items-center gap-3 rounded-2xl border border-orange-500/60 bg-[#1a130b]/95 px-4 py-3.5 shadow-xl backdrop-blur-md">
                <Loader2 className="h-5 w-5 shrink-0 animate-spin text-orange-400" />
                <div>
                  <h3 className="text-xs font-bold text-orange-200">
                    {progressStep ||
                      (project.status === "researching"
                        ? "กำลังรัน Gemini Research + Vision คัดแยกมุมภาพสินค้า..."
                        : "กำลังรัน Director Engine วิเคราะห์เสียงพากย์และเขียน Storyboard 3-Shot + Multi-Shot...")}
                  </h3>
                  <p className="text-[11px] text-orange-300/80">
                    โปรดรอสักครู่ ระบบกำลังประมวลผลกับ Gemini API...
                  </p>
                </div>
              </div>
            )}

            {(errorMsg || (!hideProjectError && project.error_message)) && (
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-rose-500 bg-rose-950/95 px-4 py-3.5 text-xs text-rose-100 shadow-2xl backdrop-blur-md">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <div className="space-y-1">
                    <div className="font-bold text-rose-200">เกิดข้อผิดพลาดในการทำงาน</div>
                    <div className="break-words text-rose-100">
                      {errorMsg || project.error_message}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30"
                  >
                    เปิดตั้งค่า API / โมเดล
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setHideProjectError(true);
                    }}
                    className="rounded-lg border border-rose-500/40 px-2.5 py-1 text-[11px] text-rose-300 hover:text-white"
                  >
                    ปิด
                  </button>
                </div>
              </div>
            )}

            {toast && (
              <div className="flex items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-950/90 px-4 py-2.5 text-xs text-emerald-200 shadow-lg backdrop-blur-md">
                <span>{toast}</span>
                <button onClick={() => setToast(null)} className="text-emerald-400 hover:text-white">
                  ปิด
                </button>
              </div>
            )}
          </div>
        )}

        {/* Scraping in Progress */}
        {project.status === "scraping" && (
          <div className="flex items-center gap-3 rounded-2xl border border-sky-500/30 bg-sky-950/20 p-5">
            <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Chrome Extension กำลังเปิดลิงก์และดึงข้อมูลสินค้าในแท็บเบื้องหลัง...
              </h3>
              <p className="text-xs text-slate-400">
                รอ Redirect ไปหน้าสินค้าจริง ดึงรูปความละเอียดสูงทุกมุม และปิดแท็บอัตโนมัติ
              </p>
            </div>
          </div>
        )}

        {/* CAPTCHA Fallback */}
        {project.status === "captcha_blocked" && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-950/20 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-400" />
                <div>
                  <h3 className="text-sm font-semibold text-amber-200">
                    Shopee ติดหน้ายืนยันตัวตน (CAPTCHA)
                  </h3>
                  <p className="text-xs text-amber-300/80">
                    แท็บ Chrome ถูกเปิดสลับขึ้นมาให้คุณเลื่อนแก้ CAPTCHA แล้ว เมื่อแก้เสร็จกด Resume ได้เลย
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                {captchaJob && (
                  <button
                    onClick={handleResumeCaptcha}
                    className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                  >
                    แก้ CAPTCHA แล้ว Resume
                  </button>
                )}
                <button
                  onClick={() => setShowFallback((v) => !v)}
                  className="rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs font-medium text-amber-200"
                >
                  {showFallback ? "ซ่อน Manual Fallback" : "กรอกข้อมูลเอง (Manual Fallback)"}
                </button>
              </div>
            </div>
          </div>
        )}

        {showFallback && (
          <form
            onSubmit={handleManualFallbackSubmit}
            className="space-y-3 rounded-2xl border border-slate-700 bg-[#0f172a] p-5"
          >
            <h3 className="text-sm font-semibold text-white">Manual Fallback — วางข้อมูลสินค้าเอง</h3>
            <div className="grid gap-3 md:grid-cols-2">
              <input
                type="text"
                placeholder="ชื่อสินค้า"
                value={fbTitle}
                onChange={(e) => setFbTitle(e.target.value)}
                className="rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white"
              />
              <input
                type="number"
                placeholder="ราคา (THB)"
                value={fbPrice}
                onChange={(e) => setFbPrice(e.target.value)}
                className="rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white"
              />
            </div>
            <textarea
              rows={3}
              placeholder="รายละเอียด / สเปกสินค้า"
              value={fbDesc}
              onChange={(e) => setFbDesc(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white"
            />
            <textarea
              rows={3}
              placeholder="URL รูปสินค้า (1 URL ต่อบรรทัด)"
              value={fbImagesText}
              onChange={(e) => setFbImagesText(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              บันทึกข้อมูลสินค้า
            </button>
          </form>
        )}

        {/* ============================================================ */}
        {/* STEP 1: Product Info, Dual Affiliate Links & Reference Images */}
        {/* ============================================================ */}
        {showStep(1) && (
          <div id="studio-step-1" className="scroll-mt-44 space-y-5">
            {/* Step 1 Guide Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-orange-500/30 bg-gradient-to-r from-orange-500/10 via-[#0f172a] to-[#0f172a] px-5 py-4">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-orange-500 text-sm font-bold text-white shadow">
                  1
                </span>
                <div>
                  <h2 className="text-sm font-bold text-white sm:text-base">
                    ขั้นที่ 1: เตรียมข้อมูลสินค้า, ลิงก์ Affiliate &amp; ภาพอ้างอิง
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-300">
                    1.1 ตรวจหรือดึงลิงก์ Affiliate (Shopee + FB) → 1.2 ปักหมุดภาพสินค้าที่คลีนและตั้งภาพ Hero #1 → จากนั้นกดไปขั้นที่ 2
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => goToStep(2)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white shadow hover:bg-orange-400"
              >
                ไปขั้นที่ 2: วิจัย &amp; เขียนบท <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* 1.1 Affiliate Link & Product Summary */}
            <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                  <span className="rounded bg-orange-500/20 px-1.5 py-0.5 text-[11px] text-orange-300">
                    1.1
                  </span>
                  <Link2 className="h-4 w-4 text-orange-400" />
                  ข้อมูลสินค้าและลิงก์ Affiliate (ขั้นกว่า Sub_id)
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleFetchDualLinks}
                    disabled={busyAction === "fetch_dual_links"}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-orange-500/40 bg-orange-500/15 px-3 py-1.5 text-[11px] font-semibold text-orange-300 transition hover:bg-orange-500/25 disabled:opacity-50"
                  >
                    {busyAction === "fetch_dual_links" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    {busyAction === "fetch_dual_links"
                      ? "กำลังดึงลิงก์ Shopee + FB..."
                      : "ดึงลิงก์ขั้นกว่า (Shopee + FB)"}
                  </button>
                  {product?.product_url && (
                    <a
                      href={product.product_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-sky-400 hover:underline"
                    >
                      เปิดหน้าสินค้าจริง <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-32 shrink-0 text-[11px] font-medium text-slate-400">
                    Sub_id 1 (EN ชื่อสินค้า)
                  </span>
                  <input
                    type="text"
                    value={affiliateSubId1}
                    onChange={(e) =>
                      setAffiliateSubId1(e.target.value.replace(/[^a-zA-Z0-9]/g, ""))
                    }
                    placeholder="เช่น SportShoes หรือปล่อยว่างให้ AI สร้างอัตโนมัติ (a-z, A-Z, 0-9)"
                    className="flex-1 rounded-xl border border-slate-700 bg-[#070b14] px-3 py-1.5 font-mono text-xs text-amber-300"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex w-32 shrink-0 items-center gap-1.5 text-[11px] font-semibold text-orange-300">
                    <span className="rounded bg-orange-500/20 px-1.5 py-0.5 text-[10px]">
                      Shopee
                    </span>
                    Sub_id 2 = Shopee
                  </span>
                  <input
                    type="text"
                    value={affiliateLinkShopee}
                    onChange={(e) => setAffiliateLinkShopee(e.target.value)}
                    placeholder="https://s.shopee.co.th/... (สำหรับลง Shopee)"
                    className="flex-1 rounded-xl border border-orange-500/30 bg-[#070b14] px-3 py-2 font-mono text-xs text-orange-200"
                  />
                  <button
                    type="button"
                    onClick={() => copyText(affiliateLinkShopee, "ลิงก์ Shopee")}
                    disabled={!affiliateLinkShopee}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  >
                    <Copy className="h-3.5 w-3.5" /> คัดลอก
                  </button>
                  {affiliateLinkShopee && (
                    <a
                      href={affiliateLinkShopee}
                      target="_blank"
                      rel="noreferrer"
                      title="เปิดลิงก์ Shopee"
                      className="inline-flex items-center rounded-xl border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:text-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex w-32 shrink-0 items-center gap-1.5 text-[11px] font-semibold text-sky-300">
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px]">
                      FB
                    </span>
                    Sub_id 2 = FB
                  </span>
                  <input
                    type="text"
                    value={affiliateLinkFb}
                    onChange={(e) => setAffiliateLinkFb(e.target.value)}
                    placeholder="https://s.shopee.co.th/... (สำหรับลง Facebook)"
                    className="flex-1 rounded-xl border border-sky-500/30 bg-[#070b14] px-3 py-2 font-mono text-xs text-sky-200"
                  />
                  <button
                    type="button"
                    onClick={() => copyText(affiliateLinkFb, "ลิงก์ FB")}
                    disabled={!affiliateLinkFb}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  >
                    <Copy className="h-3.5 w-3.5" /> คัดลอก
                  </button>
                  {affiliateLinkFb && (
                    <a
                      href={affiliateLinkFb}
                      target="_blank"
                      rel="noreferrer"
                      title="เปิดลิงก์ FB"
                      className="inline-flex items-center rounded-xl border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:text-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>

                {(!affiliateLinkShopee && !affiliateLinkFb || (affiliateLink && affiliateLink !== affiliateLinkShopee && affiliateLink !== affiliateLinkFb)) && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-32 shrink-0 text-[11px] text-slate-400">
                      ลิงก์หลัก / Manual
                    </span>
                    <input
                      type="text"
                      value={affiliateLink}
                      onChange={(e) => setAffiliateLink(e.target.value)}
                      placeholder="https://s.shopee.co.th/..."
                      className="flex-1 rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 font-mono text-xs text-emerald-300"
                    />
                    <button
                      type="button"
                      onClick={() => copyText(affiliateLink, "Affiliate Link")}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      <Copy className="h-3.5 w-3.5" /> คัดลอก
                    </button>
                  </div>
                )}
              </div>

              {product && (
                <div className="grid gap-3 rounded-xl border border-slate-800 bg-[#0b1120] p-4 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-slate-400">Item ID</div>
                    <div className="mt-0.5 font-mono text-white">{product.item_id}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">Shop ID</div>
                    <div className="mt-0.5 font-mono text-white">{product.shop_id || "-"}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">ราคา</div>
                    <div className="mt-0.5 font-semibold text-amber-300">
                      {product.price_text || (product.price != null ? `฿${product.price}` : "-")}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400">ภาพอ้างอิงที่ปักหมุด</div>
                    <div className="mt-0.5 font-semibold text-emerald-300">
                      {sortedAssets.filter((a) => a.is_pinned).length} / {sortedAssets.length} รูป
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Visual Audit & Reference Asset Selector */}
            <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[11px] text-sky-300">
                      1.2
                    </span>
                    <ImageIcon className="h-4 w-4 text-sky-400" />
                    ภาพอ้างอิงสินค้า &amp; Gemini Vision Audit ({sortedAssets.length} รูป)
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    ระบบจัดอันดับภาพคลีนและคัดแยกป้ายโปรโมชั่น/กรอบแดง Shopee ให้อัตโนมัติ (สามารถปักหมุด/ตั้งภาพ Hero #1 เองได้)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleOpenImagesFolder()}
                    disabled={openingImagesFolder}
                    title={imagesFolderPath || "เปิดโฟลเดอร์เก็บรูปสินค้าบน Google Drive"}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                  >
                    {openingImagesFolder ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderOutput className="h-3.5 w-3.5" />
                    )}
                    {openingImagesFolder ? "กำลังเปิดโฟลเดอร์..." : "เปิดโฟลเดอร์รูป (Google Drive)"}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleUploadImage}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busyAction === "upload"}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500/50 disabled:opacity-50"
                  >
                    <Upload className={`h-3.5 w-3.5 ${busyAction === "upload" ? "animate-pulse" : ""}`} />
                    {busyAction === "upload" ? "กำลังอัปโหลด..." : "อัปโหลดภาพคลีนเพิ่ม (เลือกได้หลายรูป)"}
                  </button>
                </div>
              </div>

              {sortedAssets.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {sortedAssets.map((asset) => {
                    const src = resolveMediaUrl(asset.public_url || asset.source_url);
                    const isCluttered = asset.qa_status === "warning";
                    return (
                      <div
                        key={asset.id}
                        className={`flex flex-col justify-between overflow-hidden rounded-xl border bg-[#070b14] transition ${
                          asset.is_hero
                            ? "border-orange-500 ring-1 ring-orange-500/40"
                            : asset.is_pinned
                            ? "border-emerald-500/40"
                            : "border-slate-800 opacity-75"
                        }`}
                      >
                        <div className="relative">
                          {src && (
                            <img
                              src={src}
                              alt={`Asset ${asset.id}`}
                              className="aspect-square w-full object-cover"
                            />
                          )}
                          {asset.is_hero && (
                            <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-orange-500 px-2 py-0.5 text-[10px] font-bold text-white shadow">
                              <Star className="h-2.5 w-2.5 fill-current" /> Hero #1
                            </span>
                          )}
                          {asset.clarity_score != null && (
                            <span
                              className={`absolute right-2 top-2 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                                isCluttered
                                  ? "bg-rose-950/90 text-rose-300"
                                  : "bg-slate-950/85 text-emerald-300"
                              }`}
                            >
                              {asset.clarity_score}/10
                            </span>
                          )}
                        </div>

                        <div className="space-y-2 p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                            <span className="font-semibold text-slate-200">
                              {asset.angle_type || asset.source_type}
                            </span>
                            {isCluttered && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                                มีป้าย/รก
                              </span>
                            )}
                          </div>
                          {asset.qa_notes && (
                            <p className="line-clamp-2 text-[10px] leading-snug text-slate-400">
                              {asset.qa_notes}
                            </p>
                          )}
                          <div className="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => handleTogglePin(asset)}
                              className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium ${
                                asset.is_pinned
                                  ? "bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                                  : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                              }`}
                            >
                              {asset.is_pinned ? (
                                <>
                                  <Pin className="h-3 w-3" /> ปักหมุดแล้ว
                                </>
                              ) : (
                                <>
                                  <PinOff className="h-3 w-3" /> ปักหมุดใช้
                                </>
                              )}
                            </button>
                            {!asset.is_hero && (
                              <button
                                type="button"
                                onClick={() => handleSetHero(asset)}
                                title="ตั้งเป็น Front Hero #1"
                                className="rounded-lg border border-slate-700 px-2 py-1 text-[10px] text-orange-300 hover:border-orange-500"
                              >
                                Hero
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-700 py-10 text-center text-xs text-slate-500">
                  ยังไม่มีรูปสินค้า — อัปโหลดรูปภาพเพิ่มหรือดึงจาก Extension ได้เลย
                </div>
              )}
            </div>

            {/* Step 1 Footer Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-[#0b1120] px-5 py-3.5">
              <span className="text-xs text-slate-400">
                เตรียมลิงก์และคัดภาพอ้างอิงเสร็จแล้ว? ไปขั้นถัดไปเพื่อให้ AI วิจัยสินค้าและเขียนบทได้เลย
              </span>
              <button
                type="button"
                onClick={() => goToStep(2)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-orange-500/20 hover:brightness-110"
              >
                ไปขั้นที่ 2: วิจัยสินค้า &amp; เขียนบท <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* STEP 2: AI Research, Voice/Style Config & Script Generation  */}
        {/* ============================================================ */}
        {showStep(2) && (
          <div id="studio-step-2" className="scroll-mt-44 space-y-5">
            {/* Step 2 Guide Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-purple-500/35 bg-gradient-to-r from-purple-500/10 via-[#0f172a] to-[#0f172a] px-5 py-4">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-purple-500 text-sm font-bold text-white shadow">
                  2
                </span>
                <div>
                  <h2 className="text-sm font-bold text-white sm:text-base">
                    ขั้นที่ 2: วิจัยสินค้า, ตั้งค่าโหมดเสียง &amp; เขียนบท Storyboard
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-300">
                    2.1 เลือกโหมดเสียงและสไตล์คลิป → 2.2 กดปุ่มส้ม &ldquo;รันอัตโนมัติ 1 คลิก&rdquo; (หรือพิมพ์บทเองด้านล่าง) → เสร็จแล้วไปขั้นที่ 3
                  </p>
                </div>
              </div>
              {hasStoryboard && (
                <button
                  type="button"
                  onClick={() => goToStep(3)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white shadow hover:bg-orange-400"
                >
                  ไปขั้นที่ 3: ภาพ &amp; คลิปช็อต <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* 2.1 Primary Action Bar: Auto 1-Click vs Manual Sub-steps */}
            <div className="rounded-2xl border border-orange-500/35 bg-gradient-to-br from-[#131b31] via-[#0f172a] to-[#0f172a] p-5 space-y-4">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-orange-500/20 px-2 py-0.5 text-[11px] font-bold text-orange-300">
                      ทางเลือก A (แนะนำ)
                    </span>
                    <h3 className="text-sm font-bold text-white">
                      ให้ AI วิจัยสินค้า + คัดภาพ Hero + เขียนบท &amp; Prompt ให้อัตโนมัติ
                    </h3>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    กดปุ่มส้มด้านขวาปุ่มเดียวจบ หรือเลือกกดรันแยกทีละขั้นด้านล่างได้
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleRunFullPhase2(false)}
                  disabled={isPipelineBusy}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-3 text-xs font-bold text-white shadow-lg shadow-orange-500/25 transition hover:brightness-110 disabled:opacity-50"
                >
                  {busyAction === "full_phase2" || project.status === "researching" || project.status === "scripting" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  รันวิจัย + เขียนบท &amp; แตกฉากอัตโนมัติ (1 คลิก)
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
                <span className="text-[11px] text-slate-400">หรือรันแยกทีละส่วน:</span>
                <button
                  type="button"
                  onClick={() => handleRunResearch(false)}
                  disabled={isPipelineBusy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-sky-500/50 hover:text-sky-300 disabled:opacity-50"
                >
                  {busyAction === "research" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Globe className="h-3.5 w-3.5 text-sky-400" />
                  )}
                  2A. วิจัยสินค้า + คัดภาพอย่างเดียว
                </button>

                <button
                  type="button"
                  onClick={handleRunDirector}
                  disabled={isPipelineBusy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-purple-500/50 hover:text-purple-300 disabled:opacity-50"
                >
                  {busyAction === "director" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Clapperboard className="h-3.5 w-3.5 text-purple-400" />
                  )}
                  2B. เขียนบท + Prompt อย่างเดียว
                </button>
              </div>
            </div>

            {/* 2.2 Grid: Research Summary (Left) & Voice/Style + Custom Script (Right) */}
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Left 7 Cols: Gemini Research Summary */}
              <div className="space-y-5 lg:col-span-7">
            {/* Gemini Research Summary */}
            <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                  <Globe className="h-4 w-4 text-emerald-400" />
                  ผลการวิจัยสินค้า (Gemini + Google Search Grounding)
                </h2>
                {research?.product_category && (
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] text-emerald-300">
                    {research.product_category}
                  </span>
                )}
              </div>

              {research ? (
                <div className="grid gap-4 md:grid-cols-2 text-xs">
                  <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-3.5 space-y-1.5">
                    <div className="font-semibold text-orange-300">จุดขายหลัก (Key Selling Points)</div>
                    <ul className="list-disc space-y-1 pl-4 text-slate-300">
                      {(research.key_selling_points || []).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-3.5 space-y-1.5">
                    <div className="font-semibold text-rose-300">ปัญหาผู้ใช้จริง (Pain Points)</div>
                    <ul className="list-disc space-y-1 pl-4 text-slate-300">
                      {(research.user_pain_points || []).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-3.5 space-y-1.5">
                    <div className="font-semibold text-sky-300">สเปกและรีวิวผู้ใช้จริง</div>
                    <ul className="list-disc space-y-1 pl-4 text-slate-300">
                      {(research.verified_specs || []).slice(0, 4).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                      {(research.real_user_review_insights || []).slice(0, 3).map((item, idx) => (
                        <li key={`r-${idx}`} className="text-slate-400">
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-3.5 space-y-2">
                    <div className="font-semibold text-purple-300">ไอเดีย Hook &amp; กลุ่มเป้าหมาย</div>
                    {research.target_audience && (
                      <p className="text-slate-400">กลุ่มเป้าหมาย: {research.target_audience}</p>
                    )}
                    <ul className="list-disc space-y-1 pl-4 text-slate-300">
                      {(research.suggested_hooks_th || []).map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  {(research.caption_th || (research.sources && research.sources.length > 0)) && (
                    <div className="md:col-span-2 rounded-xl border border-slate-800 bg-[#0b1120] p-3.5 space-y-2">
                      {research.caption_th && (
                        <div>
                          <span className="font-semibold text-emerald-300">แคปชันแนะนำ: </span>
                          <span className="text-slate-200">{research.caption_th}</span>
                          {research.hashtags && research.hashtags.length > 0 && (
                            <div className="mt-1 text-sky-400">{research.hashtags.join(" ")}</div>
                          )}
                        </div>
                      )}
                      {research.sources && research.sources.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1 text-[11px]">
                          <span className="text-slate-400">แหล่งอ้างอิง Search:</span>
                          {research.sources.slice(0, 5).map((s, i) => (
                            <a
                              key={i}
                              href={s.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-sky-300 hover:underline"
                            >
                              {s.title} <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-700 py-8 text-center text-xs text-slate-500">
                  ยังไม่มีผลวิจัยสินค้า — กดปุ่ม <strong>&ldquo;รันวิจัย + เขียนบท &amp; แตกฉากอัตโนมัติ&rdquo;</strong> ด้านบนได้เลย
                </div>
              )}
            </div>
              </div>

              {/* Right 5 Cols: Voiceover Suitability, Visual Preset & Custom Script (Path B) */}
              <div className="space-y-5 lg:col-span-5">
            {/* Voiceover Suitability Recommendation */}
            <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-5 space-y-3">
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                {project.voiceover_recommendation === "no_voiceover" ? (
                  <MicOff className="h-4 w-4 text-sky-400" />
                ) : (
                  <Mic className="h-4 w-4 text-orange-400" />
                )}
                วิเคราะห์ความเหมาะสมเสียงพากย์
              </h2>

              {project.voiceover_recommendation ? (
                <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        project.voiceover_recommendation === "with_voiceover"
                          ? "bg-orange-500/20 text-orange-300"
                          : "bg-sky-500/20 text-sky-300"
                      }`}
                    >
                      {project.voiceover_recommendation === "with_voiceover"
                        ? "AI แนะนำ: ควรมีเสียงพากย์ไทย"
                        : "AI แนะนำ: ไม่ต้องมีเสียงพากย์ (Visual/ASMR)"}
                    </span>
                  </div>
                  <p className="leading-relaxed text-slate-300">
                    {project.voiceover_reason}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  เมื่อรัน Director Engine ระบบจะประเมินให้อัตโนมัติว่าสินค้านี้เหมาะกับการพากย์หรือโชว์ภาพแบบ Visual/ASMR
                </p>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  สลับโหมดเสียงพากย์ (3-Way Toggle)
                </label>
                <div className="grid gap-2">
                  {[
                    { value: "auto", label: "ให้ AI แนะนำ (Auto)" },
                    { value: "with_voiceover", label: "บังคับมีเสียงพากย์" },
                    { value: "no_voiceover", label: "บังคับไม่มีเสียงพากย์ (Visual/ASMR)" },
                  ].map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-xs ${
                        audioMode === opt.value
                          ? "border-orange-500/60 bg-orange-500/10 text-white"
                          : "border-slate-800 bg-[#0b1120] text-slate-300"
                      }`}
                    >
                      <input
                        type="radio"
                        name="audio_mode"
                        checked={audioMode === opt.value}
                        onChange={() => setAudioMode(opt.value)}
                        className="accent-orange-500"
                      />
                      {opt.label}
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    สไตล์คลิป (Visual Preset)
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const livePreset = VISUAL_PRESETS[4];
                        setVisualPreset(livePreset);
                        setScenePresets(SCENE_BACKGROUND_CHIPS);
                        if (
                          !sceneBackground.trim() ||
                          MIRROR_SELFIE_SCENE_CHIPS.includes(sceneBackground.trim())
                        ) {
                          void handleSuggestSceneBg(true, true, livePreset);
                        }
                      }}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                        visualPreset.toLowerCase().includes("live seller")
                          ? "border-orange-500/60 bg-orange-500/15 text-orange-300"
                          : "border-slate-700 bg-slate-900/70 text-slate-300 hover:border-orange-500/40 hover:text-orange-200"
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      ไลฟ์ขายของ
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const mirrorPreset = VISUAL_PRESETS[5];
                        setVisualPreset(mirrorPreset);
                        setScenePresets(MIRROR_SELFIE_SCENE_CHIPS);
                        if (
                          !sceneBackground.trim() ||
                          SCENE_BACKGROUND_CHIPS.includes(sceneBackground.trim())
                        ) {
                          void handleSuggestSceneBg(true, true, mirrorPreset);
                        }
                      }}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                        visualPreset.toLowerCase().includes("mirror selfie")
                          ? "border-fuchsia-500/70 bg-fuchsia-500/20 text-fuchsia-200"
                          : "border-slate-700 bg-slate-900/70 text-slate-300 hover:border-fuchsia-500/40 hover:text-fuchsia-200"
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      เซลฟี่หน้ากระจก (เสื้อผ้า)
                    </button>
                  </div>
                </div>
                <select
                  value={visualPreset}
                  onChange={(e) => {
                    const nextPreset = e.target.value;
                    setVisualPreset(nextPreset);
                    if (nextPreset.toLowerCase().includes("mirror selfie")) {
                      setScenePresets(MIRROR_SELFIE_SCENE_CHIPS);
                      if (
                        !sceneBackground.trim() ||
                        SCENE_BACKGROUND_CHIPS.includes(sceneBackground.trim())
                      ) {
                        void handleSuggestSceneBg(true, true, nextPreset);
                      }
                    } else if (nextPreset.toLowerCase().includes("live seller")) {
                      setScenePresets(SCENE_BACKGROUND_CHIPS);
                      if (
                        !sceneBackground.trim() ||
                        MIRROR_SELFIE_SCENE_CHIPS.includes(sceneBackground.trim())
                      ) {
                        void handleSuggestSceneBg(true, true, nextPreset);
                      }
                    }
                  }}
                  className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2.5 text-xs text-white focus:border-orange-500 focus:outline-none"
                >
                  {VISUAL_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>

                {visualPreset.toLowerCase().includes("mirror selfie") && (
                  <div className="mt-2.5 rounded-xl border border-fuchsia-500/35 bg-fuchsia-950/20 px-3 py-2.5 text-[11px] leading-relaxed text-fuchsia-100/90">
                    <strong className="text-fuchsia-200">โหมดเซลฟี่หน้ากระจก (สำหรับเสื้อผ้า/แฟชั่น):</strong>{" "}
                    สร้างภาพเต็มตัวเห็นรองเท้าครบ 9:16 • แมตช์ชุด/รองเท้า/เครื่องประดับ/ทรงผมใหม่ไม่เลียนแบบร้าน •
                    นางแบบ/นายแบบตามประเภทเสื้อผ้า <strong>ถือมือถือบังใบหน้าตลอด</strong> ไม่บังรายละเอียดเสื้อผ้า •
                    คลิปวิดีโอจะยืนขยับโพสท่า/หันข้าง/หันหลังโชว์ทรงชุดโดยมือถือบังหน้าตลอดทั้งคลิป
                  </div>
                )}

                <div className="mt-3 rounded-xl border border-slate-800 bg-[#070b14]/90 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-medium text-slate-200">
                        ฉากหลัง / สถานที่ถ่ายทำ (Scene Background)
                      </span>
                      <p className="text-[11px] text-slate-400">
                        {visualPreset.toLowerCase().includes("mirror selfie")
                          ? "เลือกมุมกระจกเต็มตัวแสงธรรมชาติให้เข้ากับสไตล์เสื้อผ้า (ไม่เลียนแบบฉากร้านค้า)"
                          : "วางสินค้าบนโต๊ะสวยๆ หยิบจับ/ชี้จุดเด่น — การเรียง Shot Scene ยังคงเหมือนเดิม"}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={suggestingSceneBg}
                      onClick={() => void handleSuggestSceneBg(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-orange-500/40 bg-orange-500/10 px-2.5 py-1 text-[11px] font-medium text-orange-300 hover:bg-orange-500/20 disabled:opacity-50"
                    >
                      {suggestingSceneBg ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Wand2 className="h-3 w-3" />
                      )}
                      ให้ AI เลือกฉากหลังให้
                    </button>
                  </div>

                  <input
                    type="text"
                    value={sceneBackground}
                    onChange={(e) => setSceneBackground(e.target.value)}
                    placeholder={
                      visualPreset.toLowerCase().includes("mirror selfie")
                        ? "เช่น หน้ากระจกเต็มตัวในห้องนอนมินิมอล, มุมแต่งตัวคอนโด, บูทีคแสงธรรมชาติ..."
                        : "เช่น โกดังสินค้า, บรรยากาศบ้าน, โต๊ะในห้องครัว, สวนในบ้าน, ห้องน้ำ หรือพิมพ์เอง..."
                    }
                    className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 focus:outline-none"
                  />

                  {sceneBgReason && (
                    <p className="mt-1.5 text-[11px] text-emerald-300/90">
                      AI แนะนำ: {sceneBgReason}
                    </p>
                  )}

                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(visualPreset.toLowerCase().includes("mirror selfie")
                      ? MIRROR_SELFIE_SCENE_CHIPS
                      : scenePresets
                    ).map((preset) => {
                      const active = sceneBackground.trim() === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setSceneBackground(preset)}
                          className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                            active
                              ? "border-orange-500 bg-orange-500/20 text-orange-200"
                              : "border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-slate-500 hover:text-white"
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Custom Script Mode (BYO Script + Gemini AI Draft) */}
            <div className="rounded-2xl border border-slate-800 bg-[#0f172a] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                  <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[11px] text-sky-300">
                    ทางเลือก B
                  </span>
                  <Wand2 className="h-4 w-4 text-sky-400" />
                  พิมพ์บทเอง / ให้ AI ร่างก่อน (Custom Script)
                </h2>
              </div>
              <p className="text-[11px] text-slate-400">
                พิมพ์บทเอง หรือกดให้ Gemini ช่วยร่างบทภาษาไทยให้ก่อน แล้วแก้คำตามใจชอบก่อนแตกฉาก 3-Shot / Multi-Shot
              </p>

              {/* Gemini AI Draft Controls */}
              <div className="rounded-xl border border-sky-500/30 bg-[#0b1120] p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  ให้ Gemini ช่วยร่างบทภาษาไทยลงช่องด้านล่าง
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <select
                    value={draftScriptStyle}
                    onChange={(e) => setDraftScriptStyle(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1.5 text-[11px] text-white focus:border-sky-500 focus:outline-none"
                  >
                    <option value="รีวิวป้ายยาแบบเพื่อนเล่า (เป็นกันเอง)">
                      สไตล์: เพื่อนเล่าป้ายยา (เป็นกันเอง)
                    </option>
                    <option value="เปิดปัญหา -> แก้ปัญหาชัดเจน">
                      สไตล์: เปิดปัญหา → แก้ปัญหา
                    </option>
                    <option value="กระชับไว Hook แรง 15 วินาที">
                      สไตล์: กระชับไว Hook แรง
                    </option>
                    <option value="เน้นสเปกและจุดขายคุ้มค่า">
                      สไตล์: เน้นสเปก/ความคุ้มค่า
                    </option>
                    <option value="สุภาพ น่าเชื่อถือ">
                      สไตล์: สุภาพ น่าเชื่อถือ
                    </option>
                  </select>

                  <select
                    value={draftScriptLength}
                    onChange={(e) =>
                      setDraftScriptLength(
                        e.target.value as "short_15s" | "medium_25s" | "detailed_40s"
                      )
                    }
                    className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1.5 text-[11px] text-white focus:border-sky-500 focus:outline-none"
                  >
                    <option value="short_15s">ยาว: สั้น ~15 วิ (3–5 ประโยค)</option>
                    <option value="medium_25s">ยาว: กลาง ~25 วิ (5–7 ประโยค)</option>
                    <option value="detailed_40s">ยาว: ละเอียด ~40 วิ (7–10 ประโยค)</option>
                  </select>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={draftScriptNotes}
                    onChange={(e) => setDraftScriptNotes(e.target.value)}
                    placeholder="จุดเน้นเพิ่มเติม (ไม่บังคับ) เช่น เน้นลดราคา ส่งไว..."
                    className="flex-1 rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1.5 text-[11px] text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleDraftCustomScript}
                    disabled={isPipelineBusy}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/20 px-3 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"
                  >
                    {busyAction === "draft_custom_script" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    ให้ Gemini เขียนบทให้
                  </button>
                </div>
              </div>

              <textarea
                rows={7}
                value={customScript}
                onChange={(e) => setCustomScript(e.target.value)}
                placeholder="ตัวอย่าง:&#10;ใครที่เจอปัญหาสายชาร์จพันกันในกระเป๋า ต้องดูตัวนี้เลย...&#10;รุ่นนี้เป็นหัวพับได้ ชาร์จเร็ว 65W ตัวเดียวจบ...&#10;กดดูโปรในตะกร้ามุมซ้ายล่างได้เลย!"
                className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2.5 text-xs leading-relaxed text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCustomScriptGenerate}
                disabled={isPipelineBusy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-50"
              >
                {busyAction === "custom_script" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                สร้าง Prompt และแตกฉากจากบทนี้
              </button>
            </div>
              </div>
            </div>

            {/* Step 2 Footer Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-[#0b1120] px-5 py-3.5">
              <button
                type="button"
                onClick={() => goToStep(1)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> ย้อนกลับ: ขั้นที่ 1 (สินค้า &amp; ลิงก์)
              </button>
              <button
                type="button"
                onClick={() => goToStep(3)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-orange-500/20 hover:brightness-110"
              >
                ไปขั้นที่ 3: ทำภาพ &amp; คลิปแต่ละช็อต <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* STEP 3: Storyboard, Keyframes & Video Clips per Shot         */}
        {/* ============================================================ */}
        {showStep(3) && (
          <div id="studio-step-3" className="scroll-mt-44 space-y-5">
            {/* Step 3 Guide Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-500/10 via-[#0f172a] to-[#0f172a] px-5 py-4">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-sm font-bold text-slate-950 shadow">
                  3
                </span>
                <div>
                  <h2 className="text-sm font-bold text-white sm:text-base">
                    ขั้นที่ 3: ทำภาพ Keyframe &amp; คลิปวิดีโอแต่ละช็อต
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-300">
                    3.1 เลือกแผน (3-Shot หรือ Multi-Shot) → 3.2 ก๊อป Prompt ไปเจนเอง / อัปโหลดภาพ-คลิป / หรือเจนผ่าน ComfyUI &amp; AI Video → 3.3 เสร็จแล้วไปขั้นที่ 4
                  </p>
                </div>
              </div>
              {activeShots.length === 0 ? (
                <button
                  type="button"
                  onClick={() => goToStep(2)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-purple-500/50 bg-purple-500/15 px-4 py-2 text-xs font-bold text-purple-200 hover:bg-purple-500/25"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> กลับไปขั้นที่ 2 เพื่อสร้างบทก่อน
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => goToStep(4)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white shadow hover:bg-orange-400"
                >
                  ไปขั้นที่ 4: เสียงพากย์ &amp; ซับไทย <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Dual Storyboard Viewer & Editor */}
            <section className="rounded-2xl border border-slate-800 bg-[#0f172a] p-6 space-y-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-white">
                <Film className="h-5 w-5 text-orange-400" />
                Storyboard &amp; Video Motion Prompts (9:16 Safe Zone)
              </h2>
              <p className="text-xs text-slate-400">
                สร้างพร้อมกัน 2 รูปแบบ ทั้งแบบจบไว 3-Shot และแบบละเอียด 5–8 ช็อต แก้ไขข้อความและคัดลอก Prompt ไปใช้ใน Veo / Gemini / Kling ได้ทันที
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-slate-700 bg-[#070b14] p-1">
                <button
                  type="button"
                  onClick={() => setActiveBoardTab("3shot")}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    activeBoardTab === "3shot"
                      ? "bg-orange-500 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  แบบจบไว 3-Shot ({shots3.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveBoardTab("multishot")}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    activeBoardTab === "multishot"
                      ? "bg-orange-500 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  แบบละเอียด Multi-Shot ({shotsMulti.length})
                </button>
              </div>

              {activeShots.length > 0 && (
                <>
                  {appSettings?.execution_mode !== "prompt_only" && (
                    <button
                      type="button"
                      onClick={handleGenerateKeyframes}
                      disabled={isPipelineBusy}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                    >
                      {busyAction === "keyframes" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      เจนภาพ Keyframe ทั้งหมด
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowSafeZone((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium ${
                      showSafeZone
                        ? "border-sky-500/50 bg-sky-500/15 text-sky-300"
                        : "border-slate-700 bg-slate-900 text-slate-400"
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Safe Zone 9:16
                  </button>
                  {activeShots.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void handleCollapseToOneTake()}
                      disabled={saving || isPipelineBusy}
                      title="เหลือ Shot 1 ช็อตเดียวสำหรับถ่าย/เจนคลิปยาว แต่ยังคงคำพาดหัวเปลี่ยนไปเรื่อยๆ และพากย์เสียงยาวตลอดคลิปได้"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/15 px-3 py-2 text-xs font-semibold text-fuchsia-200 hover:bg-fuchsia-500/25 disabled:opacity-50"
                    >
                      <Film className="h-3.5 w-3.5" />
                      รวมเหลือ 1 ช็อต (One-Take)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveSettings}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    บันทึกการแก้ไข Storyboard
                  </button>
                </>
              )}
            </div>
          </div>

          {appSettings?.execution_mode === "prompt_only" && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-2.5 text-xs text-emerald-200">
              <strong>Prompt-Only Mode เปิดใช้งานอยู่:</strong> กดปุ่ม{" "}
              <strong>&ldquo;คัดลอกชุด Prompt เต็มสำหรับวางในแอป Gemini&rdquo;</strong> ในแต่ละช็อตแล้วแนบภาพสินค้าที่ปักหมุดไว้
              จากนั้นอัปโหลดภาพ 9:16 หรือไฟล์วิดีโอ `.mp4` ที่เจนเองกลับเข้ามาในช็อตนั้นเพื่อดูพรีวิว Safe Zone และตัดต่อ/Export ได้เลย
            </div>
          )}

          {/* Budget-aware AI Video Production Bar (Optional, keeps Manual Upload 100% intact) */}
          {activeShots.length > 0 && (() => {
            const activeTier = videoTiers.find((t) => t.id === selectedVideoTier) || videoTiers[0];
            const existingVidNums = new Set(
              project.assets
                .filter((a) => a.source_type === "shot_video" && a.shot_mode === activeBoardTab)
                .map((a) => a.shot_number)
            );
            const targetShots = activeShots.filter((s, idx) => {
              if (videoGenScope === "hybrid_hook_demo") {
                return idx < 2 && !existingVidNums.has(s.shot_number);
              }
              if (videoGenScope === "all_missing") {
                return !existingVidNums.has(s.shot_number);
              }
              return true;
            });
            const estThb = activeTier
              ? Math.round(
                  targetShots.reduce(
                    (sum, s) =>
                      sum + Math.max(4, Math.min(8, Number(s.duration_sec) || 5)) * activeTier.est_usd_per_sec * 34,
                    0
                  )
                )
              : 0;
            const missingRequiredKey =
              activeTier?.requires_key_type === "none"
                ? false
                : activeTier?.requires_key_type === "fal_api_key"
                ? !appSettings?.has_fal_key
                : !appSettings?.has_api_key;
            const isLocalComfyTier = activeTier?.provider === "comfyui_local";
            const canRunSelectedVideoTier =
              isLocalComfyTier || appSettings?.execution_mode !== "prompt_only";

            return (
              <div className="rounded-xl border border-amber-500/30 bg-[#0b1120] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                      <Film className="h-4 w-4" />
                      เจนคลิปภาพเคลื่อนไหว AI อัตโนมัติ (เลือกตามงบประมาณ / Pinokio ComfyUI ฟรี • หรือก๊อป Prompt ไปเจนเองด้านล่าง)
                    </div>
                    <p className="text-[11px] text-slate-400">
                      นำภาพ Keyframe 9:16 + video_motion_prompt_en ไปสร้างเป็นคลิปขยับจริง และยังอัปโหลดคลิปที่ทำเองมาใส่ทับทีละช็อตได้ตลอด
                    </p>
                  </div>
                  <div
                    className={`rounded-lg border px-3 py-1 text-xs font-semibold ${
                      isLocalComfyTier
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                        : "border-amber-500/30 bg-amber-500/10 text-amber-200"
                    }`}
                  >
                    {isLocalComfyTier
                      ? `ฟรี 0 บาท • Pinokio ComfyUI (${targetShots.length} ช็อต)`
                      : `ประมาณการงบ: ~${estThb} บาท (${targetShots.length} ช็อต)`}
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-12">
                  <div className="md:col-span-5">
                    <label className="mb-1 block text-[11px] font-medium text-slate-300">
                      1. ระดับงบประมาณ / โมเดล AI Video
                    </label>
                    <select
                      value={selectedVideoTier}
                      onChange={(e) => {
                        const nextTier = e.target.value;
                        setSelectedVideoTier(nextTier);
                        if (nextTier.startsWith("comfyui_") && videoGenScope === "hybrid_hook_demo") {
                          setVideoGenScope("all_missing");
                        }
                      }}
                      className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                    >
                      {videoTiers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.provider === "comfyui_local"
                            ? t.label
                            : `${t.label} (~${t.est_thb_per_5s}฿/5วิ)`}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-4">
                    <label className="mb-1 block text-[11px] font-medium text-slate-300">
                      2. ขอบเขตการเจน (คุมงบ)
                    </label>
                    <select
                      value={videoGenScope}
                      onChange={(e) =>
                        setVideoGenScope(
                          e.target.value as "hybrid_hook_demo" | "all_missing" | "all_force"
                        )
                      }
                      className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                    >
                      <option value="hybrid_hook_demo">
                        ประหยัดงบ ~50%: เจนเฉพาะ Shot 1–2 (Hybrid)
                      </option>
                      <option value="all_missing">
                        เจนทุกช็อตที่ยังไม่มีคลิป (ไม่ทับคลิปที่อัปโหลดเอง)
                      </option>
                      <option value="all_force">
                        Full Auto: เจนใหม่ทับทุกช็อตในแผน
                      </option>
                    </select>
                  </div>

                  <div className="flex items-end md:col-span-3">
                    {!canRunSelectedVideoTier ? (
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(true)}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        เปิดใช้โหมด Auto ในตั้งค่า
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleGenerateShotVideos}
                        disabled={isPipelineBusy || targetShots.length === 0}
                        className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold hover:brightness-110 disabled:opacity-50 ${
                          isLocalComfyTier
                            ? "bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950"
                            : "bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950"
                        }`}
                      >
                        {busyAction === "generate_videos" ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Video className="h-4 w-4" />
                        )}
                        {isLocalComfyTier
                          ? `เจน ComfyUI อัตโนมัติ (${targetShots.length} ช็อต)`
                          : `เจนคลิป AI (${targetShots.length} ช็อต)`}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>{activeTier?.description}</span>
                  {isLocalComfyTier && comfyStatus && (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                        comfyStatus.model_ready || comfyStatus.running
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {comfyStatus.note} (Workflow: {comfyStatus.workflow_file})
                    </span>
                  )}
                  {missingRequiredKey && (
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      className="font-semibold text-amber-300 underline hover:text-amber-200"
                    >
                      ยังไม่ได้ใส่ {activeTier?.requires_key_type === "fal_api_key" ? "FAL_API_KEY" : "GEMINI_API_KEY"} — คลิกเพื่อตั้งค่า
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {activeShots.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-700 py-12 text-center text-xs text-slate-500">
              ยังไม่มี Storyboard — กลับไปขั้นที่ 2 แล้วกด <strong>&ldquo;รันวิจัย + เขียนบท &amp; แตกฉากอัตโนมัติ&rdquo;</strong> หรือใช้ <strong>พิมพ์บทเอง</strong>
            </div>
          ) : (
            <div className="grid items-start gap-4 md:grid-cols-2">
              {activeShots.map((shot, idx) => {
                const shotAsset = project.assets.find(
                  (a) =>
                    a.source_type === "generated_keyframe" &&
                    a.shot_mode === activeBoardTab &&
                    a.shot_number === shot.shot_number
                );
                const shotVideoAsset = project.assets.find(
                  (a) =>
                    a.source_type === "shot_video" &&
                    a.shot_mode === activeBoardTab &&
                    a.shot_number === shot.shot_number
                );
                const shotImgSrc = shotAsset
                  ? resolveMediaUrl(shotAsset.public_url || shotAsset.source_url)
                  : null;
                const shotVidSrc = shotVideoAsset
                  ? resolveMediaUrl(shotVideoAsset.public_url || shotVideoAsset.source_url)
                  : null;
                const uploadKey = `${activeBoardTab}-${shot.shot_number}`;
                const activePreview =
                  shotPreviewMode[uploadKey] || (shotVidSrc ? "video" : "image");
                const isQaWarning = shotAsset?.qa_status === "warning";
                const isRegening = regeneratingShotKey === uploadKey;

                return (
                <div
                  key={`${activeBoardTab}-${shot.shot_number}-${idx}`}
                  className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-[#0b1120] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-lg bg-orange-500/20 px-2.5 py-1 text-xs font-bold text-orange-300">
                        Shot {shot.shot_number}
                      </span>
                      <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] font-medium text-slate-200">
                        {shot.shot_role}
                      </span>
                      {shotAsset && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isQaWarning
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-emerald-500/20 text-emerald-300"
                          }`}
                        >
                          QA {shotAsset.clarity_score ?? "-"}/10 {isQaWarning ? "• ควรแก้" : "• ตรงปก"}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <div className="flex items-center gap-1">
                        <span>เวลา:</span>
                        <input
                          type="number"
                          step="0.5"
                          min="1"
                          value={shot.duration_sec}
                          onChange={(e) =>
                            updateShotField(
                              activeBoardTab,
                              idx,
                              "duration_sec",
                              parseFloat(e.target.value) || 3
                            )
                          }
                          className="w-14 rounded border border-slate-700 bg-[#070b14] px-1.5 py-0.5 text-center text-xs text-white"
                        />
                        <span>วิ</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRequestDeleteShot(shot, idx)}
                        disabled={isPipelineBusy || deletingShotKey !== null}
                        title={`ลบ Shot ${shot.shot_number}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-40"
                      >
                        {deletingShotKey === uploadKey ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                        ลบช็อต
                      </button>
                    </div>
                  </div>

                  {/* Vision QA Warning Banner */}
                  {isQaWarning && shotAsset?.qa_notes && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-[11px] text-amber-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>{shotAsset.qa_notes}</span>
                    </div>
                  )}

                  {/* Keyframe Actions: Copy Gemini Bundle, Upload Manual Keyframe, Regenerate Shot */}
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-[#070b14] p-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          buildGeminiPromptBundle(shot),
                          `ชุด Prompt เต็มสำหรับวางในแอป Gemini (Shot ${shot.shot_number})`
                        )
                      }
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:brightness-110"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      คัดลอกชุด Prompt เต็มสำหรับวางในแอป Gemini
                    </button>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-sky-500/50 hover:text-sky-300">
                      {uploadingShotKey === uploadKey ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" />
                      )}
                      อัปโหลดภาพ Keyframe เอง
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          handleUploadShotImage(activeBoardTab, shot.shot_number, f);
                          e.target.value = "";
                        }}
                      />
                    </label>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20">
                      {uploadingVideoKey === uploadKey ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Video className="h-3.5 w-3.5" />
                      )}
                      อัปโหลดคลิปวิดีโอ (.mp4 / .mov)
                      <input
                        type="file"
                        accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          handleUploadShotVideo(activeBoardTab, shot.shot_number, f);
                          e.target.value = "";
                        }}
                      />
                    </label>

                    {appSettings?.execution_mode !== "prompt_only" && (
                      <button
                        type="button"
                        onClick={() => handleRegenerateShot(shot.shot_number, shotAsset?.qa_notes)}
                        disabled={isPipelineBusy || isRegening}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-[11px] font-semibold text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
                      >
                        {isRegening ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        Regenerate Shot
                      </button>
                    )}

                    {(appSettings?.execution_mode !== "prompt_only" ||
                      selectedVideoTier.startsWith("comfyui_")) && (
                      <button
                        type="button"
                        onClick={() => handleGenerateSingleShotVideo(shot.shot_number)}
                        disabled={isPipelineBusy || generatingVideoShotKey === uploadKey}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50 ${
                          selectedVideoTier.startsWith("comfyui_")
                            ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                            : "border-orange-500/50 bg-orange-500/15 text-orange-200 hover:bg-orange-500/25"
                        }`}
                      >
                        {generatingVideoShotKey === uploadKey ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Film className="h-3.5 w-3.5" />
                        )}
                        {selectedVideoTier.startsWith("comfyui_")
                          ? "เจนคลิป ComfyUI ช็อตนี้"
                          : "เจนคลิป AI ช็อตนี้"}
                      </button>
                    )}
                  </div>

                  {/* 9:16 Shot Preview (Video or Keyframe Image) with Safe Zone Overlay */}
                  {(shotVidSrc || shotImgSrc) && (
                    <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-800 bg-[#05080f] p-3">
                      {shotVidSrc && shotImgSrc && (
                        <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-[10px]">
                          <button
                            type="button"
                            onClick={() =>
                              setShotPreviewMode((prev) => ({ ...prev, [uploadKey]: "video" }))
                            }
                            className={`rounded-md px-2.5 py-1 font-semibold ${
                              activePreview === "video"
                                ? "bg-amber-500 text-slate-950"
                                : "text-slate-300"
                            }`}
                          >
                            ดูวิดีโอ
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setShotPreviewMode((prev) => ({ ...prev, [uploadKey]: "image" }))
                            }
                            className={`rounded-md px-2.5 py-1 font-semibold ${
                              activePreview === "image"
                                ? "bg-sky-500 text-white"
                                : "text-slate-300"
                            }`}
                          >
                            ดูภาพนิ่ง
                          </button>
                        </div>
                      )}

                      <div className="relative aspect-[9/16] w-52 overflow-hidden rounded-lg border border-slate-700 bg-black">
                        {activePreview === "video" && shotVidSrc ? (
                          <video
                            key={`${shotVidSrc}-${videoBust}`}
                            src={`${shotVidSrc}?t=${videoBust}`}
                            controls
                            playsInline
                            loop
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          shotImgSrc && (
                            <img
                              src={shotImgSrc}
                              alt={`Shot ${shot.shot_number} Preview`}
                              className="h-full w-full object-cover"
                            />
                          )
                        )}
                        {showSafeZone && (
                          <div className="pointer-events-none absolute inset-0">
                            {/* Top 15% */}
                            <div className="absolute inset-x-0 top-0 flex h-[15%] items-center justify-center border-b border-dashed border-amber-400/70 bg-amber-500/15 text-[9px] font-semibold text-amber-200">
                              Top UI 15%
                            </div>
                            {/* Right 18% */}
                            <div className="absolute bottom-[25%] right-0 top-[15%] flex w-[18%] items-center justify-center border-l border-dashed border-rose-400/70 bg-rose-500/15 text-[8px] font-semibold text-rose-200 [writing-mode:vertical-rl]">
                              Icons 18%
                            </div>
                            {/* Bottom 25% */}
                            <div className="absolute inset-x-0 bottom-0 flex h-[25%] items-center justify-center border-t border-dashed border-rose-400/80 bg-rose-500/25 text-[9px] font-semibold text-rose-100">
                              Caption / ตะกร้า 25%
                            </div>
                          </div>
                        )}
                      </div>
                      {shotVidSrc && activePreview === "video" && (
                        <span className="text-[10px] text-amber-300/90">
                          คลิปวิดีโอพร้อมตัดต่อ ({activeBoardTab} Shot {shot.shot_number})
                        </span>
                      )}
                      {shotAsset?.qa_notes && !isQaWarning && activePreview === "image" && (
                        <span className="text-[10px] text-emerald-300/80">{shotAsset.qa_notes}</span>
                      )}
                    </div>
                  )}

                  {/* Thai Script Line */}
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      บทพากย์ภาษาไทย (thai_script_line)
                    </label>
                    <textarea
                      rows={2}
                      value={shot.thai_script_line}
                      placeholder="(โหมดไม่มีเสียงพากย์ / Visual Only)"
                      onChange={(e) =>
                        updateShotField(activeBoardTab, idx, "thai_script_line", e.target.value)
                      }
                      className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1.5 text-xs text-white focus:border-orange-500 focus:outline-none"
                    />
                  </div>

                  {/* On-screen Text */}
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      ข้อความขึ้นจอ (on_screen_text_th)
                    </label>
                    <input
                      type="text"
                      value={shot.on_screen_text_th}
                      onChange={(e) =>
                        updateShotField(activeBoardTab, idx, "on_screen_text_th", e.target.value)
                      }
                      className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1.5 text-xs font-semibold text-amber-300 focus:border-orange-500 focus:outline-none"
                    />
                  </div>

                  {/* Image Prompt EN */}
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[11px] font-medium text-sky-300">
                        Image Keyframe Prompt (9:16 Safe Zone)
                      </label>
                      <button
                        type="button"
                        onClick={() => copyText(shot.image_prompt_en, `Image Prompt Shot ${shot.shot_number}`)}
                        className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-white"
                      >
                        <Copy className="h-3 w-3" /> Copy
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={shot.image_prompt_en}
                      onChange={(e) =>
                        updateShotField(activeBoardTab, idx, "image_prompt_en", e.target.value)
                      }
                      className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-slate-200 focus:border-sky-500 focus:outline-none"
                    />
                  </div>

                  {/* Video Motion Prompt EN */}
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[11px] font-medium text-purple-300">
                        Video Motion Prompt (Veo / Gemini / Kling)
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(shot.video_motion_prompt_en, `Video Motion Prompt Shot ${shot.shot_number}`)
                        }
                        className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-white"
                      >
                        <Copy className="h-3 w-3" /> Copy
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={shot.video_motion_prompt_en}
                      onChange={(e) =>
                        updateShotField(activeBoardTab, idx, "video_motion_prompt_en", e.target.value)
                      }
                      className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-slate-200 focus:border-purple-500 focus:outline-none"
                    />
                  </div>
                </div>
                );
              })}
            </div>
          )}
            </section>

            {/* Step 3 Footer Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-[#0b1120] px-5 py-3.5">
              <button
                type="button"
                onClick={() => goToStep(2)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> ย้อนกลับ: ขั้นที่ 2 (วิจัย &amp; เขียนบท)
              </button>
              <button
                type="button"
                onClick={() => goToStep(4)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-orange-500/20 hover:brightness-110"
              >
                ไปขั้นที่ 4: เสียงพากย์ &amp; ซับไทย <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* STEP 4: Thai Voiceover (.mp3) & SRT Subtitles                */}
        {/* ============================================================ */}
        {showStep(4) && (
          <div id="studio-step-4" className="scroll-mt-44 space-y-5">
            {/* Step 4 Guide Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-gradient-to-r from-emerald-500/10 via-[#0f172a] to-[#0f172a] px-5 py-4">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-sm font-bold text-slate-950 shadow">
                  4
                </span>
                <div>
                  <h2 className="text-sm font-bold text-white sm:text-base">
                    ขั้นที่ 4: สร้างเสียงพากย์ไทย (.mp3) &amp; ซับไตเติ้ล (.srt)
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-300">
                    4.1 กดปุ่ม &ldquo;1. ดึงบทพากย์มาแก้ไขเป็นประโยคๆ&rdquo; เพื่อตรวจเว้นวรรค → 4.2 เลือกเสียงแล้วกด &ldquo;2. สร้างเสียงพากย์ + .srt&rdquo; → 4.3 ฟังพรีวิวแล้วไปขั้นที่ 5
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => goToStep(5)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white shadow hover:bg-orange-400"
              >
                {isNoVoiceoverMode ? "ข้ามไปขั้นที่ 5: ตัดต่อคลิป" : "ไปขั้นที่ 5: ตัดต่อ & ดาวน์โหลด"}{" "}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {isNoVoiceoverMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-sky-950/25 px-4 py-3 text-xs text-sky-200">
                <span>
                  <strong>โหมดไม่มีเสียงพากย์ (Visual/ASMR):</strong> โปรเจกต์นี้ตั้งค่าไม่ใช้เสียงพากย์ คุณสามารถกดข้ามไปขั้นที่ 5 เพื่อตัดต่อใส่เพลง BGM และพาดหัวได้เลย (หรือจะสร้างเสียงด้านล่างก็ได้)
                </span>
                <button
                  type="button"
                  onClick={() => goToStep(5)}
                  className="shrink-0 rounded-lg bg-sky-500 px-3 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-sky-400"
                >
                  ข้ามไปขั้นที่ 5 →
                </button>
              </div>
            )}

            {/* Phase 3: Thai Voiceover (2-Step Sentence Editor + Multi-Provider Voices) + SRT Subtitles */}
            <section className="rounded-2xl border border-slate-800 bg-[#0f172a] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-white">
                <Volume2 className="h-5 w-5 text-emerald-400" />
                เสียงพากย์ไทย (.mp3) &amp; ซับไตเติ้ล (.srt UTF-8 BOM)
              </h2>
              <p className="text-xs text-slate-400">
                ขั้นตอนที่ 1: ดึงบทมาแก้การเว้นวรรคทีละประโยคก่อน → ขั้นตอนที่ 2: เลือกเสียงพากย์ไทยแล้วกดสร้างเสียง
              </p>
            </div>
            <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-semibold text-emerald-300">
              Free &amp; AI Voices • No Freeze
            </span>
          </div>

          {/* Step 1: Choose Source & Load Editable Sentence-by-Sentence Script */}
          <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-4 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-[220px] flex-1">
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  ขั้นที่ 1: เลือกแหล่งบทพากย์ที่ต้องการนำมาแก้ไข
                </label>
                <select
                  value={ttsMode}
                  onChange={(e) => setTtsMode(e.target.value as "3shot" | "multishot" | "custom")}
                  className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                >
                  <option value="3shot">บทจาก 3-Shot</option>
                  <option value="multishot">บทจาก Multi-Shot</option>
                  <option value="custom">บทพากย์อิสระทั้งคลิป (Custom Script — ไม่อิงจำนวนช็อต)</option>
                </select>
              </div>

              <button
                type="button"
                onClick={handlePrepareTTSScript}
                disabled={isPipelineBusy}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {busyAction === "prepare_tts" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                1. ดึงบทพากย์มาแก้ไขเป็นประโยคๆ
              </button>
            </div>

            {ttsSentences.length > 0 ? (
              <div className="space-y-2.5 pt-2 border-t border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>
                    ตรวจพบ <strong className="text-emerald-300">{ttsSentences.length} ประโยค</strong>{" "}
                    {ttsScriptPreparedMode ? `(จากโหมด ${ttsScriptPreparedMode})` : ""} —{" "}
                    แก้ไขคำ/ลบเว้นวรรคที่ผิด หรือปรับจังหวะหยุดพักท้ายประโยคได้อิสระ
                  </span>
                  <button
                    type="button"
                    onClick={() => addTtsSentenceAfter(ttsSentences.length - 1)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1 text-[11px] text-slate-200 hover:border-emerald-500/50"
                  >
                    <Plus className="h-3 w-3" /> เพิ่มประโยคใหม่
                  </button>
                </div>

                <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                  {ttsSentences.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col gap-2 rounded-xl border border-slate-800 bg-[#070b14] p-2.5 sm:flex-row sm:items-start"
                    >
                      <div className="flex items-center gap-1.5 pt-1 sm:w-24 sm:flex-col sm:items-start">
                        <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                          ประโยค #{idx + 1}
                        </span>
                        {item.shot_number && (
                          <span className="text-[10px] text-slate-500">Shot {item.shot_number}</span>
                        )}
                      </div>

                      <textarea
                        rows={2}
                        value={item.text}
                        onChange={(e) => updateTtsSentence(idx, { text: e.target.value })}
                        placeholder="พิมพ์ประโยคภาษาไทย..."
                        className="flex-1 rounded-lg border border-slate-700/80 bg-[#0b1120] px-2.5 py-1.5 text-xs leading-relaxed text-white focus:border-emerald-500 focus:outline-none"
                      />

                      <div className="flex flex-wrap items-center gap-1.5 sm:flex-col sm:items-end">
                        <select
                          value={String(item.pause_sec)}
                          onChange={(e) =>
                            updateTtsSentence(idx, { pause_sec: parseFloat(e.target.value) })
                          }
                          title="จังหวะหยุดหายใจหลังประโยคนี้"
                          className="rounded-lg border border-slate-700 bg-[#0b1120] px-2 py-1 text-[11px] text-slate-200 focus:border-emerald-500 focus:outline-none"
                        >
                          <option value="0.1">พัก 0.1s (ต่อเนื่อง)</option>
                          <option value="0.2">พัก 0.2s (สั้น)</option>
                          <option value="0.3">พัก 0.3s (ปกติ)</option>
                          <option value="0.5">พัก 0.5s (เว้นจังหวะ)</option>
                          <option value="0.8">พัก 0.8s (หยุดนาน)</option>
                        </select>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => addTtsSentenceAfter(idx)}
                            title="แทรกประโยคใหม่ด้านล่าง"
                            className="rounded-md border border-slate-700 bg-[#0b1120] px-2 py-1 text-[10px] text-slate-300 hover:border-emerald-500/60"
                          >
                            + แทรก
                          </button>
                          {idx < ttsSentences.length - 1 && (
                            <button
                              type="button"
                              onClick={() => mergeTtsSentenceWithNext(idx)}
                              title="รวมกับประโยคถัดไป"
                              className="rounded-md border border-slate-700 bg-[#0b1120] px-2 py-1 text-[10px] text-sky-300 hover:border-sky-500/60"
                            >
                              รวม
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeTtsSentence(idx)}
                            title="ลบประโยคนี้"
                            className="rounded-md border border-slate-700 bg-[#0b1120] p-1 text-rose-400 hover:border-rose-500/60"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-700/80 bg-[#070b14]/70 px-4 py-4 text-center text-xs text-slate-400">
                กดปุ่ม <strong className="text-emerald-300">&ldquo;1. ดึงบทพากย์มาแก้ไขเป็นประโยคๆ&rdquo;</strong>{" "}
                ด้านขวาเพื่อแตกบทพากย์ขึ้นมาให้ตรวจแก้คำและการเว้นวรรคก่อนสร้างเสียง
              </div>
            )}
          </div>

          {/* Step 2: Voice Selector + Speed + Generate Audio */}
          <div className="grid gap-4 md:grid-cols-4">
            <div className="md:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                ขั้นที่ 2: เลือกเสียงพากย์ไทย ({ttsVoices.length || 15} ตัวเลือก)
              </label>
              <select
                value={ttsVoice}
                onChange={(e) => setTtsVoice(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              >
                {ttsVoices.length > 0 ? (
                  <>
                    <optgroup label="แนะนำ: เสียงหญิงไทยฟรี • เร็ว ไม่ค้าง 100%">
                      {ttsVoices
                        .filter((v) => v.provider === "google_free")
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="Microsoft Edge Neural (ฟรี • มี Auto-Fallback)">
                      {ttsVoices
                        .filter((v) => v.provider === "edge_tts")
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="Gemini 2.5 Flash AI Studio Voices (ใช้ Gemini API Key)">
                      {ttsVoices
                        .filter((v) => v.provider === "gemini_tts")
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                    </optgroup>
                  </>
                ) : (
                  <>
                    <option value="google-th-female">Google หญิงไทย (มาตรฐาน • เร็ว ไม่ค้าง 100%)</option>
                    <option value="google-th-female-sweet">Google หญิงไทย (โทนสดใส • เสียงสูงน่ารัก)</option>
                    <option value="google-th-female-calm">Google หญิงไทย (โทนสุภาพ • นุ่มทุ้ม)</option>
                    <option value="th-TH-NiwatNeural">Niwat (ชาย Edge AI • ชัดเจน เร็วมาก)</option>
                    <option value="th-TH-PremwadeeNeural">Premwadee (หญิง Edge AI • มี Auto-Fallback)</option>
                  </>
                )}
              </select>
              {ttsVoices.find((v) => v.id === ttsVoice)?.description && (
                <p className="mt-1 text-[10px] text-slate-400">
                  {ttsVoices.find((v) => v.id === ttsVoice)?.description}
                </p>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                ความเร็วเสียง
              </label>
              <select
                value={ttsRate}
                onChange={(e) => setTtsRate(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="+0%">+0% (ความเร็วปกติ)</option>
                <option value="+5%">+5% (กระชับเล็กน้อย)</option>
                <option value="+10%">+10% (แนะนำ Reels/TikTok)</option>
                <option value="+15%">+15% (กระชับเร็ว)</option>
              </select>
            </div>

            <div className="flex items-start pt-5">
              <button
                type="button"
                onClick={handleGenerateTTS}
                disabled={isPipelineBusy || ttsSentences.length === 0}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
              >
                {busyAction === "tts" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
                2. สร้างเสียงพากย์ + .srt
              </button>
            </div>
          </div>

          {ttsNotice && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>{ttsNotice}</span>
            </div>
          )}

          {/* Audio Player + Editable SRT */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">
                  เครื่องเล่นเสียงพากย์ไทย (voiceover_th.mp3)
                </span>
                {project.audio_path && (
                  <a
                    href={`${resolveMediaUrl(project.audio_path)}?t=${audioBust}`}
                    download="voiceover_th.mp3"
                    className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                  >
                    <Download className="h-3.5 w-3.5" /> ดาวน์โหลด MP3
                  </a>
                )}
              </div>

              {project.audio_path ? (
                <audio
                  key={`${project.audio_path}-${audioBust}`}
                  controls
                  src={`${resolveMediaUrl(project.audio_path)}?t=${audioBust}`}
                  className="w-full"
                />
              ) : (
                <div className="rounded-lg border border-dashed border-slate-700 py-6 text-center text-xs text-slate-500">
                  ยังไม่มีไฟล์เสียง — กดปุ่ม &ldquo;สร้างเสียงพากย์ + .srt&rdquo; ด้านบนได้เลย
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <FileText className="h-3.5 w-3.5 text-sky-400" />
                  ตัวแก้ไขซับไตเติ้ล (.srt • UTF-8 with BOM)
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleGenerateTimedSrtWithoutAudio()}
                    title="สร้างซับเปลี่ยนไปเรื่อยๆ ตามความยาวคลิป (เหมาะกับโหมดไม่ใส่เสียงพากย์ หรือจะแก้เวลาเอง)"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-sky-500/50"
                  >
                    <Wand2 className="h-3 w-3 text-sky-400" />
                    สร้างซับ .srt แบบไม่มีเสียงพากย์
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSrt}
                    disabled={busyAction === "save_srt" || !srtDraft}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
                  >
                    {busyAction === "save_srt" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Save className="h-3 w-3" />
                    )}
                    บันทึก .srt
                  </button>
                </div>
              </div>
              <textarea
                rows={7}
                value={srtDraft}
                onChange={(e) => setSrtDraft(e.target.value)}
                placeholder="1&#10;00:00:00,000 --> 00:00:02,200&#10;ข้อความซับไตเติ้ลภาษาไทย..."
                className="w-full rounded-lg border border-slate-700 bg-[#070b14] p-2.5 font-mono text-[11px] leading-relaxed text-slate-200 focus:border-sky-500 focus:outline-none"
              />
            </div>
              </div>
            </section>

            {/* Step 4 Footer Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-[#0b1120] px-5 py-3.5">
              <button
                type="button"
                onClick={() => goToStep(3)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> ย้อนกลับ: ขั้นที่ 3 (ภาพ &amp; คลิปช็อต)
              </button>
              <button
                type="button"
                onClick={() => goToStep(5)}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-orange-500/20 hover:brightness-110"
              >
                ไปขั้นที่ 5: ตัดต่อรวมคลิป &amp; ดาวน์โหลด <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* STEP 5: Final Auto Video Render, Affiliate Links & Export    */}
        {/* ============================================================ */}
        {showStep(5) && (
          <div id="studio-step-5" className="scroll-mt-44 space-y-5">
            {/* Step 5 Guide Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-500/40 bg-gradient-to-r from-violet-500/15 via-[#0f172a] to-[#0f172a] px-5 py-4">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-violet-500 text-sm font-bold text-white shadow">
                  5
                </span>
                <div>
                  <h2 className="text-sm font-bold text-white sm:text-base">
                    ขั้นที่ 5: ตัดต่อรวมคลิป 9:16 &amp; ดาวน์โหลดพร้อมโพสต์
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-300">
                    5.1 ปรับสไตล์ฟอนต์/พาดหัว + เลือกเพลง BGM → 5.2 กด Render 9:16 MP4 → 5.3 ดาวน์โหลดคลิป &amp; คัดลอกลิงก์ Shopee / FB ไปโพสต์
                  </p>
                </div>
              </div>

              <div className="inline-flex rounded-xl border border-slate-700 bg-[#070b14] p-1">
                <button
                  type="button"
                  onClick={() => setActiveBoardTab("3shot")}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeBoardTab === "3shot"
                      ? "bg-violet-500 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  แผน 3-Shot ({shots3.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveBoardTab("multishot")}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeBoardTab === "multishot"
                      ? "bg-violet-500 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  แผน Multi-Shot ({shotsMulti.length})
                </button>
              </div>
            </div>

            {/* Phase 4: Auto Video Assembler (BGM + Switches + FFmpeg Render + 9:16 Player) */}
        {(() => {
          const platformTag = (headlineStyle.margin_r ?? 70) > 100 ? "Shopee" : "FB IG Tiktok";
          const rawProductName = project.product?.title || project.name || `project_${project.id}`;
          const sanitizedProductLabel =
            rawProductName
              .replace(/[\\/:*?"<>|%#?&]+/g, "")
              .replace(/\s+/g, " ")
              .trim()
              .replace(/^[._\s]+|[._\s]+$/g, "")
              .slice(0, 50)
              .replace(/^[._\s]+|[._\s]+$/g, "") || "product";
          const expectedFilename = `${sanitizedProductLabel} - ${platformTag} - ${activeBoardTab}_9x16.mp4`;

          const finalAssets = [...project.assets]
            .filter((a) => a.source_type === "final_video" && a.shot_mode === activeBoardTab)
            .reverse();
          const matchingPlacementAsset = finalAssets.find((a) =>
            (a.angle_type || "").includes(`(${platformTag})`)
          );
          const activeFinalAsset = matchingPlacementAsset || finalAssets[0] || null;
          const useRenderResult =
            renderResult &&
            renderResult.shot_mode === activeBoardTab &&
            (!matchingPlacementAsset || renderResult.platform_tag === platformTag);

          const finalVideoUrl = useRenderResult
            ? resolveMediaUrl(renderResult.public_url)
            : activeFinalAsset
            ? resolveMediaUrl(activeFinalAsset.public_url)
            : null;
          const finalDownloadUrl = useRenderResult
            ? `${API_BASE}${renderResult.download_url}`
            : activeFinalAsset
            ? `${API_BASE}/api/projects/${project.id}/download-video/${activeBoardTab}?asset_id=${activeFinalAsset.id}`
            : `${API_BASE}/api/projects/${project.id}/download-video/${activeBoardTab}`;
          const activeFilename =
            (useRenderResult && renderResult.filename) ||
            (activeFinalAsset?.public_url?.split("/").pop() ?? null) ||
            (activeFinalAsset?.local_path?.split(/[/\\]/).pop() ?? null);

          // Resolve Shot 1 background media for Live Typography Preview
          const firstShotNum = activeShots[0]?.shot_number ?? 1;
          const shot1Vid = project.assets.find(
            (a) =>
              a.source_type === "shot_video" &&
              a.shot_mode === activeBoardTab &&
              a.shot_number === firstShotNum
          );
          const shot1Kf = project.assets.find(
            (a) =>
              a.source_type === "generated_keyframe" &&
              a.shot_mode === activeBoardTab &&
              a.shot_number === firstShotNum
          );
          const heroRef = sortedAssets[0];
          const previewBgVideo = shot1Vid ? resolveMediaUrl(shot1Vid.public_url) : null;
          const previewBgImg = shot1Kf
            ? resolveMediaUrl(shot1Kf.public_url || shot1Kf.source_url)
            : heroRef
            ? resolveMediaUrl(heroRef.public_url || heroRef.source_url)
            : null;
          const firstSrtLine = (() => {
            const lines = (srtDraft || "")
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter((l) => l && !/^\d+$/.test(l) && !l.includes("-->"));
            return lines[0] || activeShots[0]?.thai_script_line || "";
          })();

          return (
            <section className="rounded-2xl border border-violet-500/40 bg-gradient-to-br from-[#0f172a] via-[#171331] to-[#0f172a] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-bold text-white">
                    <Scissors className="h-5 w-5 text-violet-400" />
                    ตัดต่อและรวมคลิปอัตโนมัติ (Auto Video Render — {activeBoardTab === "3shot" ? "3-Shot" : "Multi-Shot"})
                  </h2>
                  <p className="text-xs text-slate-400">
                    รวมคลิปแต่ละช็อตเป็น 1080×1920 30fps (ช็อตที่ไม่มีวิดีโอจะใช้ภาพนิ่งซูมเข้าอัตโนมัติ) + ผสมเสียงพากย์ + BGM + ฝังข้อความและซับไทยด้วย FFmpeg (.ass)
                  </p>
                </div>
                <span className="rounded-full bg-violet-500/20 px-3 py-1 text-[11px] font-semibold text-violet-200">
                  Phase 4 • 9:16 H.264 Ready
                </span>
              </div>

              {/* Live Typography & Subtitle Styler + 9:16 Live Preview */}
              <TypographyStyler
                fonts={fontsList}
                headlineStyle={headlineStyle}
                subtitleStyle={subtitleStyle}
                onChangeHeadline={setHeadlineStyle}
                onChangeSubtitle={setSubtitleStyle}
                includeHeadline={includeHeadline}
                includeSubtitles={includeSubtitles}
                previewImageUrl={previewBgImg}
                previewVideoUrl={previewBgVideo}
                sampleHeadline={
                  headlineMode === "independent"
                    ? independentHeadlines.find((h) => h.text.trim())?.text ||
                      activeShots[0]?.on_screen_text_th
                    : activeShots[0]?.on_screen_text_th
                }
                sampleSubtitle={firstSrtLine}
              />

              <div className="grid gap-6 lg:grid-cols-3">
                {/* Controls Column (2 cols) */}
                <div className="space-y-4 lg:col-span-2">
                  {/* BGM Library & Volume */}
                  <div className="rounded-xl border border-slate-800 bg-[#0b1120] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-white">
                        <Music className="h-4 w-4 text-amber-400" />
                        คลังเพลงประกอบ (BGM — ใช้ซ้ำได้ทุกโปรเจกต์)
                      </label>

                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-amber-500/50 hover:text-amber-300">
                        {busyAction === "upload_bgm" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Upload className="h-3.5 w-3.5" />
                        )}
                        อัปโหลดเพลง (.mp3 / .wav)
                        <input
                          type="file"
                          accept=".mp3,.wav,.m4a,.aac,audio/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            handleUploadBgm(f);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={selectedBgm}
                        onChange={(e) => setSelectedBgm(e.target.value)}
                        className="flex-1 rounded-xl border border-slate-700 bg-[#070b14] px-3 py-2 text-xs text-white focus:border-violet-500 focus:outline-none"
                      >
                        <option value="">-- ไม่ใส่เพลงประกอบ (No BGM) --</option>
                        {bgmList.map((b) => (
                          <option key={b.filename} value={b.filename}>
                            {b.filename} ({(b.size_bytes / 1024).toFixed(0)} KB)
                          </option>
                        ))}
                      </select>

                      {selectedBgm && (
                        <button
                          type="button"
                          onClick={() => handleDeleteBgm(selectedBgm)}
                          title="ลบเพลงนี้ออกจากคลัง"
                          className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-rose-300 hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-xs">
                      <span className="w-36 text-slate-300">
                        ความดังเพลง: <strong className="text-amber-300">{Math.round(bgmVolume * 100)}%</strong>
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.01"
                        value={bgmVolume}
                        onChange={(e) => setBgmVolume(parseFloat(e.target.value))}
                        className="flex-1 accent-amber-400"
                      />
                    </div>
                  </div>

                  {/* Render Switches */}
                  <div className="grid gap-3 sm:grid-cols-2 rounded-xl border border-slate-800 bg-[#0b1120] p-4 text-xs">
                    <div className="space-y-2">
                      <label className="flex cursor-pointer items-center gap-2 text-slate-200">
                        <input
                          type="checkbox"
                          checked={includeHeadline}
                          onChange={(e) => setIncludeHeadline(e.target.checked)}
                          className="accent-amber-400"
                        />
                        ใส่ข้อความพาดหัวสีเหลือง (on_screen_text_th)
                      </label>
                      {includeHeadline && (
                        <div className="pl-6">
                          <select
                            value={headlinePosition}
                            onChange={(e) => {
                              const pos = e.target.value as "top" | "bottom_mid";
                              setHeadlinePosition(pos);
                              setHeadlineStyle((prev) => ({
                                ...prev,
                                alignment: pos === "bottom_mid" ? 2 : 8,
                                margin_v: pos === "bottom_mid" ? 650 : 310,
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-2.5 py-1.5 text-[11px] text-amber-300"
                          >
                            <option value="top">ตำแหน่ง: ด้านบนใน Safe Zone</option>
                            <option value="bottom_mid">ตำแหน่ง: กลางค่อนล่าง</option>
                          </select>
                        </div>
                      )}
                      <div className="space-y-2 rounded-lg border border-slate-800/80 bg-[#070b14]/70 p-2.5">
                        <div className="text-[11px] font-medium text-slate-300">
                          โหมดจังหวะคำพาดหัว:
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setHeadlineMode("per_shot")}
                            className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${
                              headlineMode === "per_shot"
                                ? "border-amber-400 bg-amber-400/15 text-amber-200"
                                : "border-slate-700 bg-[#0b1120] text-slate-400 hover:text-white"
                            }`}
                          >
                            ตามแต่ละ Shot
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHeadlineMode("independent");
                              if (independentHeadlines.length === 0) {
                                handleSeedHeadlinesFromShots();
                              }
                            }}
                            className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${
                              headlineMode === "independent"
                                ? "border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-200"
                                : "border-slate-700 bg-[#0b1120] text-slate-400 hover:text-white"
                            }`}
                          >
                            อิสระ (เปลี่ยนเรื่อยๆ)
                          </button>
                        </div>

                        {headlineMode === "independent" && (
                          <div className="space-y-2 pt-1.5 border-t border-slate-800/80">
                            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-400">
                              <span>ไม่ต้องอิงจำนวนคลิป (เว้นเวลา = แบ่งเท่าๆ กันทั้งคลิป)</span>
                              <div className="flex flex-wrap gap-1">
                                <button
                                  type="button"
                                  onClick={handleSeedHeadlinesFromShots}
                                  className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-amber-200 hover:border-amber-400"
                                >
                                  ดึงจากทุก Shot
                                </button>
                                <button
                                  type="button"
                                  onClick={handleSeedHeadlinesFromScript}
                                  className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-sky-200 hover:border-sky-400"
                                >
                                  ดึงจากบทพากย์
                                </button>
                              </div>
                            </div>

                            <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                              {independentHeadlines.map((h, hIdx) => (
                                <div key={hIdx} className="flex items-center gap-1.5">
                                  <span className="w-5 shrink-0 text-center text-[10px] font-bold text-fuchsia-300">
                                    #{hIdx + 1}
                                  </span>
                                  <input
                                    type="text"
                                    value={h.text}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setIndependentHeadlines((prev) =>
                                        prev.map((item, idx) =>
                                          idx === hIdx ? { ...item, text: val } : item
                                        )
                                      );
                                    }}
                                    placeholder="ข้อความพาดหัว..."
                                    className="flex-1 rounded-md border border-slate-700 bg-[#0b1120] px-2 py-1 text-[11px] text-white focus:border-fuchsia-400 focus:outline-none"
                                  />
                                  <input
                                    type="number"
                                    min={0.5}
                                    max={60}
                                    step={0.5}
                                    value={h.duration_sec ?? ""}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      const num = raw === "" ? null : parseFloat(raw);
                                      setIndependentHeadlines((prev) =>
                                        prev.map((item, idx) =>
                                          idx === hIdx
                                            ? { ...item, duration_sec: Number.isNaN(num) ? null : num }
                                            : item
                                        )
                                      );
                                    }}
                                    placeholder="อัตโนมัติ"
                                    title="เวลาแสดง (วินาที) — ปล่อยว่างเพื่อให้ระบบแบ่งเวลาเท่าๆ กันตลอดคลิป"
                                    className="w-16 rounded-md border border-slate-700 bg-[#0b1120] px-1.5 py-1 text-center text-[10px] text-slate-200 focus:border-fuchsia-400 focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setIndependentHeadlines((prev) =>
                                        prev.filter((_, idx) => idx !== hIdx)
                                      )
                                    }
                                    className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                                    title="ลบพาดหัวนี้"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              ))}
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                setIndependentHeadlines((prev) => [
                                  ...prev,
                                  { text: "", duration_sec: null },
                                ])
                              }
                              className="inline-flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-fuchsia-500/40 bg-fuchsia-500/5 py-1 text-[11px] font-medium text-fuchsia-200 hover:bg-fuchsia-500/15"
                            >
                              <Plus className="h-3 w-3" /> เพิ่มคำพาดหัวช่วงถัดไป
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <label className="flex cursor-pointer items-center gap-2 text-slate-200">
                        <input
                          type="checkbox"
                          checked={includeSubtitles}
                          onChange={(e) => setIncludeSubtitles(e.target.checked)}
                          className="accent-violet-500"
                        />
                        ฝังซับไตเติ้ลภาษาไทย (.srt เหนือโซนล่าง 25%)
                      </label>

                      <label className="flex cursor-pointer items-center gap-2 text-slate-200">
                        <input
                          type="checkbox"
                          checked={includeVoiceover}
                          onChange={(e) => handleToggleIncludeVoiceover(e.target.checked)}
                          className="accent-emerald-500"
                        />
                        ใส่เสียงพากย์ภาษาไทย (voiceover_th.mp3)
                      </label>

                      {includeVoiceover && (
                        <label className="flex cursor-pointer items-start gap-2 pl-5 text-[11px] text-emerald-200/90">
                          <input
                            type="checkbox"
                            checked={syncDurationToVoiceover}
                            onChange={(e) => setSyncDurationToVoiceover(e.target.checked)}
                            className="mt-0.5 accent-emerald-400"
                          />
                          <span>
                            ขยายความยาวคลิปให้พอดีเสียงพากย์อัตโนมัติ (มี 1 คลิปก็เล่น/วนจนจบเสียงพากย์)
                          </span>
                        </label>
                      )}

                      <label className="flex cursor-pointer items-center gap-2 text-slate-200">
                        <input
                          type="checkbox"
                          checked={keepOriginalAudio}
                          onChange={(e) => setKeepOriginalAudio(e.target.checked)}
                          className="accent-sky-500"
                        />
                        คงเสียงต้นฉบับจากคลิปไว้เบาๆ (ASMR / ไม่มีพากย์)
                      </label>
                    </div>
                  </div>

                  {(() => {
                    const uploadedVideoNums = activeShots
                      .filter((s) =>
                        project.assets.some(
                          (a) =>
                            a.source_type === "shot_video" &&
                            a.shot_mode === activeBoardTab &&
                            a.shot_number === s.shot_number
                        )
                      )
                      .map((s) => s.shot_number);
                    if (activeShots.length > 1 && uploadedVideoNums.length === 1) {
                      return (
                        <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 px-3.5 py-2 text-[11px] text-emerald-200">
                          ตรวจพบคลิปวิดีโอเฉพาะ <strong>Shot {uploadedVideoNums[0]}</strong> (แผนมี {activeShots.length} ช็อต) — ระบบจะนำคลิปนี้ไปเล่นต่อเนื่องทั้งวิดีโอให้อัตโนมัติโดยไม่ต้องลบ Shot ที่เหลือทิ้งครับ
                        </div>
                      );
                    }
                    return null;
                  })()}

                  {/* Render Button */}
                  <button
                    type="button"
                    onClick={handleRenderVideo}
                    disabled={isPipelineBusy || activeShots.length === 0}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 via-purple-600 to-fuchsia-600 px-6 py-3.5 text-sm font-bold text-white shadow-xl shadow-purple-500/20 transition hover:brightness-110 disabled:opacity-50"
                  >
                    {busyAction === "render_video" ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" />
                        กำลัง Render วิดีโอ 9:16 ด้วย FFmpeg...
                      </>
                    ) : (
                      <>
                        <Scissors className="h-5 w-5" />
                        ตัดต่อและรวมคลิปเป็นไฟล์เดียว (Render 9:16 MP4 • {platformTag})
                      </>
                    )}
                  </button>
                  <p className="text-[11px] text-slate-400">
                    ชื่อไฟล์ที่จะได้:{" "}
                    <span className="font-mono text-slate-200">{expectedFilename}</span>
                  </p>
                </div>

                {/* Final 9:16 Video Player & Download */}
                <div className="flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-[#05080f] p-4 space-y-3">
                  {finalVideoUrl ? (
                    <>
                      <div className="relative aspect-[9/16] w-56 overflow-hidden rounded-xl border border-violet-500/50 bg-black shadow-2xl">
                        <video
                          key={`${finalVideoUrl}-${videoBust}`}
                          src={`${finalVideoUrl}?t=${videoBust}`}
                          controls
                          playsInline
                          className="h-full w-full object-cover"
                        />
                      </div>
                      {activeFilename && (
                        <p className="w-full break-all text-center font-mono text-[10px] text-slate-300">
                          {activeFilename}
                        </p>
                      )}
                      <a
                        href={finalDownloadUrl}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-500"
                      >
                        <Download className="h-4 w-4" />
                        ดาวน์โหลดคลิปพร้อมโพสต์ (.mp4)
                      </a>
                      {finalAssets.length > 1 && (
                        <div className="flex w-full flex-wrap items-center justify-center gap-1.5 pt-1">
                          {finalAssets.map((fa) => {
                            const fName =
                              fa.public_url?.split("/").pop() ||
                              fa.local_path?.split(/[/\\]/).pop() ||
                              `video_${fa.id}.mp4`;
                            const isShopee = fName.includes("Shopee");
                            return (
                              <a
                                key={fa.id}
                                href={`${API_BASE}/api/projects/${project.id}/download-video/${activeBoardTab}?asset_id=${fa.id}`}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium transition ${
                                  isShopee
                                    ? "border-orange-500/40 bg-orange-500/10 text-orange-200 hover:bg-orange-500/20"
                                    : "border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20"
                                }`}
                                title={fName}
                              >
                                <Download className="h-3 w-3" />
                                {isShopee ? "Shopee (.mp4)" : "FB IG Tiktok (.mp4)"}
                              </a>
                            );
                          })}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="py-16 text-center text-xs text-slate-500 space-y-1">
                      <Video className="mx-auto h-8 w-8 text-slate-600" />
                      <p>ยังไม่มีวิดีโอที่ Render สำหรับแผนนี้</p>
                      <p className="text-[11px]">อัปโหลดคลิปในช็อต (หรือใช้ภาพ Keyframe) แล้วกด Render</p>
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })()}

            {/* 5.2 Quick Copy Affiliate Links & Caption for Posting */}
            {(affiliateLinkShopee || affiliateLinkFb || affiliateLink || research?.caption_th) && (
              <section className="rounded-2xl border border-emerald-500/30 bg-[#0f172a] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] text-emerald-300">
                      พร้อมโพสต์
                    </span>
                    <Link2 className="h-4 w-4 text-emerald-400" />
                    คัดลอกลิงก์ Affiliate &amp; แคปชันสำหรับลงคลิป
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      const lines: string[] = [];
                      const cap = (research?.caption_th || "").trim();
                      if (cap) {
                        const tags = research?.hashtags?.length ? research.hashtags.join(" ") : "";
                        lines.push(tags ? `${cap} ${tags}` : cap);
                      }
                      const sh = affiliateLinkShopee.trim();
                      const fb = affiliateLinkFb.trim();
                      const mainLink = affiliateLink.trim();
                      if (sh) lines.push(`shopee: ${sh}`);
                      if (fb) lines.push(`FB: ${fb}`);
                      if (!sh && !fb && mainLink) lines.push(`shopee: ${mainLink}`);
                      copyText(lines.join("\n"), "แคปชั่น + ลิงก์ Affiliate");
                    }}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow hover:bg-emerald-500"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    คัดลอกแคปชั่น+ลิงก์
                  </button>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  {affiliateLinkShopee && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-xs">
                      <span className="shrink-0 font-bold text-orange-300">Shopee:</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-orange-100">
                        {affiliateLinkShopee}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(affiliateLinkShopee, "ลิงก์ Shopee")}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-orange-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-orange-400"
                      >
                        <Copy className="h-3 w-3" /> คัดลอก
                      </button>
                    </div>
                  )}
                  {affiliateLinkFb && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs">
                      <span className="shrink-0 font-bold text-sky-300">FB:</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-sky-100">
                        {affiliateLinkFb}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(affiliateLinkFb, "ลิงก์ FB")}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-sky-500"
                      >
                        <Copy className="h-3 w-3" /> คัดลอก
                      </button>
                    </div>
                  )}
                  {!affiliateLinkShopee && !affiliateLinkFb && affiliateLink && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs md:col-span-2">
                      <span className="shrink-0 font-bold text-emerald-300">Affiliate:</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-emerald-100">
                        {affiliateLink}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(affiliateLink, "Affiliate Link")}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                      >
                        <Copy className="h-3 w-3" /> คัดลอก
                      </button>
                    </div>
                  )}
                </div>
                {research?.caption_th && (
                  <div className="flex flex-col gap-2 rounded-xl border border-slate-800 bg-[#0b1120] p-3 text-xs sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="font-semibold text-emerald-300">แคปชันแนะนำ:</div>
                      <p className="text-slate-200">{research.caption_th}</p>
                      {research.hashtags && research.hashtags.length > 0 && (
                        <p className="text-sky-400">{research.hashtags.join(" ")}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          `${research.caption_th}${
                            research.hashtags?.length ? `\n\n${research.hashtags.join(" ")}` : ""
                          }`,
                          "แคปชันและแฮชแท็ก"
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:border-emerald-500/50 hover:text-white"
                    >
                      <Copy className="h-3 w-3" /> คัดลอกแคปชัน
                    </button>
                  </div>
                )}
              </section>
            )}

            {/* 5.3 1-Click Project Pack Export (Optional Backup / CapCut Package) */}
            <section className="rounded-2xl border border-orange-500/30 bg-gradient-to-br from-[#0f172a] via-[#131b31] to-[#0f172a] p-6 space-y-4">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-bold text-white">
                    <FolderOutput className="h-5 w-5 text-orange-400" />
                    ส่งออกแพ็กเกจไฟล์ทั้งหมด (1-Click Project Pack Export)
                  </h2>
                  <p className="text-xs text-slate-400">
                    สำหรับนำไปตัดต่อต่อใน CapCut หรือเก็บสำรอง: รวมรูปสินค้า (`01_product_refs`), ภาพ 9:16 (`02_keyframes_*`), เสียง+ซับ (`03_audio_sub`) และ `04_production_sheet.md` เป็น `.zip`
                  </p>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={handleExportPack}
                    disabled={isPipelineBusy}
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-orange-500/20 hover:brightness-110 disabled:opacity-50"
                  >
                    {busyAction === "export" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FolderOutput className="h-4 w-4" />
                    )}
                    1-Click Export โฟลเดอร์งาน
                  </button>

                  <a
                    href={`${API_BASE}/api/projects/${project.id}/export-zip`}
                    className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-600/20 px-4 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-600/30"
                  >
                    <Download className="h-4 w-4" />
                    ดาวน์โหลด .zip
                  </a>
                </div>
              </div>

              {(exportResult || project.export_dir) && (
                <div className="rounded-xl border border-slate-800 bg-[#070b14] p-4 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-emerald-300">
                      Path โฟลเดอร์งานในเครื่อง:
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          exportResult?.export_dir || project.export_dir || "",
                          "Export Folder Path"
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:text-white"
                    >
                      <Copy className="h-3 w-3" /> คัดลอก Path
                    </button>
                  </div>
                  <div className="break-all font-mono text-[11px] text-amber-300">
                    {exportResult?.export_dir || project.export_dir}
                  </div>
                  {exportResult?.files && exportResult.files.length > 0 && (
                    <div className="pt-2">
                      <div className="mb-1 text-[11px] font-medium text-slate-400">
                        ไฟล์ที่ส่งออก ({exportResult.files.length} ไฟล์):
                      </div>
                      <div className="grid max-h-36 gap-1 overflow-y-auto font-mono text-[10px] text-slate-300 sm:grid-cols-2">
                        {exportResult.files.map((f, i) => (
                          <div key={i}>• {f}</div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Step 5 Footer Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-[#0b1120] px-5 py-3.5">
              <button
                type="button"
                onClick={() => goToStep(4)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> ย้อนกลับ: ขั้นที่ 4 (เสียงพากย์ &amp; ซับไทย)
              </button>
              <Link
                href="/"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow hover:bg-emerald-500"
              >
                <CheckCircle2 className="h-4 w-4" /> เสร็จสิ้น — กลับหน้าหลัก
              </Link>
            </div>
          </div>
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={(cfg) => {
          setAppSettings(cfg);
          setToast("อัปเดต API Key & โหมดการทำงานเรียบร้อยแล้ว (มีผลทันที)");
        }}
      />

      <QuotaModal
        open={quotaModal.open}
        detail={quotaModal.detail}
        onClose={() => setQuotaModal({ open: false, detail: "" })}
        onSwitchPromptOnly={handleSwitchToPromptOnly}
        onOpenSettings={() => {
          setQuotaModal({ open: false, detail: "" });
          setSettingsOpen(true);
        }}
      />

      {deleteShotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-[#0f172a] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-base font-bold text-white">
                  <Trash2 className="h-4 w-4 text-rose-400" />
                  ยืนยันการลบ Shot {deleteShotModal.shot.shot_number} ({deleteShotModal.shot.shot_role})
                </h3>
                <p className="mt-1 text-xs text-slate-300">
                  {deleteShotModal.nextShotNumber !== null
                    ? `Shot นี้มี${
                        deleteShotModal.hasOnScreenText && deleteShotModal.hasScript
                          ? "ข้อความขึ้นจอและบทพากย์"
                          : deleteShotModal.hasOnScreenText
                          ? "ข้อความขึ้นจอ"
                          : "บทพากย์"
                      }อยู่ ต้องการย้ายไปแทรกใน Shot ถัดไป (Shot ${deleteShotModal.nextShotNumber}) ไหม?`
                    : deleteShotModal.prevShotNumber !== null
                    ? `Shot นี้เป็น Shot สุดท้าย และมี${
                        deleteShotModal.hasOnScreenText && deleteShotModal.hasScript
                          ? "ข้อความขึ้นจอและบทพากย์"
                          : deleteShotModal.hasOnScreenText
                          ? "ข้อความขึ้นจอ"
                          : "บทพากย์"
                      }อยู่ ต้องการย้ายไปต่อท้าย Shot ก่อนหน้า (Shot ${deleteShotModal.prevShotNumber}) ไหม?`
                    : "Shot นี้มีข้อความขึ้นจอหรือบทพากย์อยู่ ต้องการลบใช่ไหม?"}
                </p>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-800 bg-[#070b14] p-3.5 text-xs">
              {deleteShotModal.hasOnScreenText && (
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                    ข้อความขึ้นจอ (on_screen_text_th)
                  </div>
                  <div className="mt-0.5 whitespace-pre-wrap font-semibold text-amber-200">
                    {deleteShotModal.shot.on_screen_text_th}
                  </div>
                </div>
              )}
              {deleteShotModal.hasScript && (
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                    บทพากย์ภาษาไทย (thai_script_line)
                  </div>
                  <div className="mt-0.5 whitespace-pre-wrap text-slate-200">
                    {deleteShotModal.shot.thai_script_line}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 pt-1">
              {deleteShotModal.nextShotNumber !== null && (
                <button
                  type="button"
                  disabled={deletingShotKey !== null}
                  onClick={() =>
                    executeDeleteShot(
                      deleteShotModal.shotMode,
                      deleteShotModal.shot.shot_number,
                      "move_next"
                    )
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  {deletingShotKey ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  ย้ายไปแทรกใน Shot ถัดไป (Shot {deleteShotModal.nextShotNumber}) แล้วลบ Shot นี้
                </button>
              )}

              {deleteShotModal.nextShotNumber === null &&
                deleteShotModal.prevShotNumber !== null && (
                  <button
                    type="button"
                    disabled={deletingShotKey !== null}
                    onClick={() =>
                      executeDeleteShot(
                        deleteShotModal.shotMode,
                        deleteShotModal.shot.shot_number,
                        "move_prev"
                      )
                    }
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {deletingShotKey ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    ย้ายไปต่อท้าย Shot ก่อนหน้า (Shot {deleteShotModal.prevShotNumber}) แล้วลบ Shot นี้
                  </button>
                )}

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={deletingShotKey !== null}
                  onClick={() =>
                    executeDeleteShot(
                      deleteShotModal.shotMode,
                      deleteShotModal.shot.shot_number,
                      "discard"
                    )
                  }
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50"
                >
                  ลบเลย ไม่ต้องย้ายข้อความ
                </button>
                <button
                  type="button"
                  disabled={deletingShotKey !== null}
                  onClick={() => setDeleteShotModal(null)}
                  className="inline-flex items-center justify-center rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 disabled:opacity-50"
                >
                  ยกเลิก
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
