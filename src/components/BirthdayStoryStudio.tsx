"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  DownloadSimple,
  Moon,
  ShareNetwork,
  Sparkle,
  Sun,
  Trash
} from "@phosphor-icons/react";
import {
  BIRTHDAY_CLOTH_SWATCHES,
  BIRTHDAY_STORY_PRESET_QUOTES
} from "@/config/birthday";
import {
  exportBirthdayStoryPngBlob,
  loadImageElement,
  mergeBirthdayStoryMeta,
  renderBirthdayStoryToCanvas
} from "@/lib/birthday-story-canvas";
import type {
  BirthdayStoryCardTheme,
  BirthdayStoryMeta,
  BirthdayStoryTemplate,
  Book
} from "@/types/library";

interface BirthdayStoryStudioProps {
  book: Book;
  onPatchBook: (patch: Record<string, unknown>) => Promise<void>;
}

async function compressPortraitToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const maxEdge = 1600;
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const scale = Math.min(1, maxEdge / Math.max(iw, ih));
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable.");
    ctx.drawImage(img, 0, 0, w, h);
    return c.toDataURL("image/jpeg", 0.9);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function BirthdayStoryStudio({
  book,
  onPatchBook
}: BirthdayStoryStudioProps) {
  const [title, setTitle] = useState(book.title);
  const [spineColor, setSpineColor] = useState(book.spineColor);
  const [spineTextColor, setSpineTextColor] = useState(book.spineTextColor);
  const [meta, setMeta] = useState<BirthdayStoryMeta>(() =>
    mergeBirthdayStoryMeta(book.birthdayStoryMeta)
  );
  const [coverSrc, setCoverSrc] = useState<string | undefined>(book.coverUrl);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">(
    "saved"
  );
  const [toast, setToast] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingPatchRef = useRef<Record<string, unknown> | null>(null);
  const onPatchBookRef = useRef(onPatchBook);
  onPatchBookRef.current = onPatchBook;

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2800);
  };

  // Sync external cover URL updates once upload completes so canvas switches to cached /api/covers/... URL
  useEffect(() => {
    if (!uploadingPhoto && book.coverUrl !== coverSrc) {
      setCoverSrc(book.coverUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.coverUrl, uploadingPhoto]);

  // Load cover photo into HTMLImageElement for crisp WYSIWYG Canvas drawing
  useEffect(() => {
    if (!coverSrc) {
      setLoadedImg(null);
      return;
    }
    let cancelled = false;
    loadImageElement(coverSrc)
      .then((img) => {
        if (!cancelled) setLoadedImg(img);
      })
      .catch(() => {
        if (!cancelled) setLoadedImg(null);
      });
    return () => {
      cancelled = true;
    };
  }, [coverSrc]);

  // Render live WYSIWYG 1080x1920 preview onto canvas whenever any control changes
  useEffect(() => {
    let cancelled = false;
    const draw = () => {
      if (cancelled || !canvasRef.current) return;
      renderBirthdayStoryToCanvas(canvasRef.current, {
        title,
        spineColor,
        spineTextColor,
        meta,
        template: meta.preferredTemplate,
        cardTheme: meta.preferredCardTheme,
        coverImage: loadedImg
      });
    };
    draw();
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(draw);
    }
    return () => {
      cancelled = true;
    };
  }, [title, spineColor, spineTextColor, meta, loadedImg]);

  const scheduleSave = useCallback(
    (
      nextTitle: string,
      nextMeta: BirthdayStoryMeta,
      nextSpineColor: string,
      extra?: Record<string, unknown>
    ) => {
      const payload: Record<string, unknown> = {
        ...(pendingPatchRef.current || {}),
        title: nextTitle.trim() || "For Mila",
        subtitle: nextMeta.editionSubtitle,
        authors: [nextMeta.byline.trim() || "A Story of You"],
        spineColor: nextSpineColor,
        birthdayStoryMeta: nextMeta,
        ...(extra || {})
      };
      pendingPatchRef.current = payload;
      setSaveState("saving");
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const toSend = pendingPatchRef.current;
        pendingPatchRef.current = null;
        if (!toSend) return;
        void onPatchBookRef
          .current(toSend)
          .then(() => setSaveState("saved"))
          .catch(() => {
            setSaveState("error");
            flashToast("Could not save changes — please retry.");
          });
      }, 450);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (pendingPatchRef.current) {
        const toSend = pendingPatchRef.current;
        pendingPatchRef.current = null;
        void onPatchBookRef.current(toSend).catch(() => undefined);
      }
    };
  }, []);

  const updateMetaField = <K extends keyof BirthdayStoryMeta>(
    key: K,
    value: BirthdayStoryMeta[K]
  ) => {
    setMeta((prev) => {
      const next = { ...prev, [key]: value };
      scheduleSave(title, next, spineColor);
      return next;
    });
  };

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    scheduleSave(nextTitle, meta, spineColor);
  };

  const handleSelectCloth = (color: string, textColor: string) => {
    setSpineColor(color);
    setSpineTextColor(textColor);
    scheduleSave(title, meta, color);
  };

  const handlePhotoUpload = async (file: File) => {
    const prevCover = coverSrc;
    setUploadingPhoto(true);
    setSaveState("saving");
    try {
      const dataUrl = await compressPortraitToDataUrl(file);
      setCoverSrc(dataUrl);
      await onPatchBook({
        coverUrl: dataUrl,
        spineColor,
        birthdayStoryMeta: meta
      });
      setSaveState("saved");
      flashToast("Portrait saved to cover.");
    } catch {
      setCoverSrc(prevCover);
      setSaveState("error");
      flashToast("Could not upload that photo. Please try again.");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = async () => {
    const prevCover = coverSrc;
    setCoverSrc(undefined);
    setLoadedImg(null);
    setSaveState("saving");
    try {
      await onPatchBook({ coverUrl: null });
      setSaveState("saved");
      flashToast("Photo removed — using typographic cover.");
    } catch {
      setCoverSrc(prevCover);
      setSaveState("error");
      flashToast("Could not remove photo.");
    }
  };

  const buildCurrentBlob = async (): Promise<Blob> => {
    return exportBirthdayStoryPngBlob({
      title,
      spineColor,
      spineTextColor,
      meta,
      template: meta.preferredTemplate,
      cardTheme: meta.preferredCardTheme,
      coverImage: loadedImg
    });
  };

  const handleDownloadPng = async () => {
    setExporting(true);
    try {
      const blob = await buildCurrentBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `for-mila-dec01-${meta.preferredTemplate}-${meta.preferredCardTheme}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      flashToast("Downloaded 1080×1920 PNG ready for Instagram Stories.");
    } catch {
      flashToast("Could not export PNG.");
    } finally {
      setExporting(false);
    }
  };

  const handleShareToStories = async () => {
    setExporting(true);
    try {
      const blob = await buildCurrentBlob();
      const file = new File(
        [blob],
        `for-mila-dec01-${meta.preferredTemplate}.png`,
        { type: "image/png" }
      );
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          files: [file],
          title: `${title.trim() || "For Mila"} — 1st December`
        });
        flashToast("Shared card.");
        return;
      }
      // Fallback to direct download on desktop browsers without Web Share files
      await handleDownloadPng();
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        flashToast("Share unavailable — downloading PNG instead.");
        await handleDownloadPng();
      }
    } finally {
      setExporting(false);
    }
  };

  const templates: Array<{ id: BirthdayStoryTemplate; label: string }> = [
    { id: "cover", label: "1. Cover Poster" },
    { id: "dedication", label: "2. Dedication" },
    { id: "colophon", label: "3. Colophon" }
  ];

  const cardThemes: Array<{ id: BirthdayStoryCardTheme; label: string }> = [
    { id: "paper", label: "Archival Paper" },
    { id: "night", label: "Night Paper" }
  ];

  return (
    <div
      data-testid="birthday-story-studio"
      className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-8"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--hairline)] pb-4">
        <div>
          <span className="lbl inline-flex items-center gap-1.5 text-[10.5px] text-[var(--terracotta,#B85D3B)]">
            <Sparkle size={12} weight="fill" />
            1ST DECEMBER · INSTAGRAM STORY STUDIO
          </span>
          <h3 className="serif mt-1 text-2xl font-normal text-[var(--ink)] sm:text-3xl">
            Birthday Edition Keepsake
          </h3>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Upload Mila&apos;s portrait, adjust her edition details, and export
            crisp 1080×1920 cards for Instagram Stories.
          </p>
        </div>
        <span className="mono text-[11px] text-[var(--muted)]">
          {saveState === "saving"
            ? "Saving..."
            : saveState === "error"
              ? "Save failed"
              : "Saved to shelf"}
        </span>
      </div>

      {toast && (
        <div
          role="status"
          data-testid="birthday-story-toast"
          className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--hairline)] bg-[var(--cobalt-soft)] px-3.5 py-2 text-xs font-medium text-[var(--cobalt)]"
        >
          <Check size={13} weight="bold" />
          {toast}
        </div>
      )}

      {/* Main 2-column Studio Grid */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:items-start">
        {/* Left: Live 9:16 WYSIWYG Preview & Export Actions */}
        <div className="flex min-w-0 flex-col items-center gap-3.5 rounded-2xl border border-[var(--hairline)] bg-[var(--surface)] p-4">
          {/* Template Switcher */}
          <div
            className="flex w-full flex-wrap items-center justify-center gap-1 rounded-full border border-[var(--hairline)] bg-[var(--sheet)] p-1"
            role="tablist"
            aria-label="Story card template"
          >
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={meta.preferredTemplate === t.id}
                onClick={() => updateMetaField("preferredTemplate", t.id)}
                className={`lbl flex-1 rounded-full px-2 py-1.5 text-[10px] transition-colors ${
                  meta.preferredTemplate === t.id
                    ? "bg-[var(--ink)] text-[var(--sheet)]"
                    : "text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Paper / Night Backdrop Toggle */}
          <div className="flex items-center gap-1.5">
            {cardThemes.map((th) => (
              <button
                key={th.id}
                type="button"
                onClick={() => updateMetaField("preferredCardTheme", th.id)}
                className={`lbl inline-flex h-7 items-center gap-1 rounded-full border px-3 text-[10px] transition-colors ${
                  meta.preferredCardTheme === th.id
                    ? "border-transparent bg-[var(--cobalt)] text-white"
                    : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                {th.id === "night" ? <Moon size={11} /> : <Sun size={11} />}
                {th.label}
              </button>
            ))}
          </div>

          {/* Live 9:16 Canvas Preview */}
          <div className="w-full max-w-[310px] overflow-hidden rounded-2xl border border-[var(--hairline)] shadow-lg">
            <canvas
              ref={canvasRef}
              data-testid="birthday-story-canvas"
              className="block aspect-[9/16] h-auto w-full"
            />
          </div>

          {/* 1-Tap Export & Share Buttons */}
          <div className="flex w-full flex-col gap-2 sm:flex-row">
            <button
              type="button"
              disabled={exporting}
              data-testid="download-story-png-btn"
              onClick={() => void handleDownloadPng()}
              className="lbl box-btn box-btn-solid h-10 flex-1 justify-center px-4 text-[11px]"
            >
              <DownloadSimple size={14} weight="bold" />
              {exporting ? "Rendering..." : "Download 1080×1920 PNG"}
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleShareToStories()}
              className="lbl box-btn h-10 justify-center px-4 text-[11px]"
            >
              <ShareNetwork size={14} />
              Share
            </button>
          </div>
          <p className="mono text-center text-[10px] text-[var(--muted)]">
            Safe-zoned for Instagram Stories · No private URL shown
          </p>
        </div>

        {/* Right: Portrait Upload, Cloth Picker & Editable Details */}
        <div className="min-w-0 space-y-5">
          {/* Portrait Cover & Framing */}
          <section className="rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="lbl text-[11px] font-semibold text-[var(--ink)]">
                  Her Portrait Cover
                </h4>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                  Appears on both her 3D shelf book and exported IG Stories.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  data-testid="birthday-photo-input"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void handlePhotoUpload(f);
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => fileInputRef.current?.click()}
                  className="lbl box-btn box-btn-solid h-8 px-3 text-[10.5px]"
                >
                  <Camera size={13} />
                  {uploadingPhoto
                    ? "Uploading..."
                    : coverSrc
                      ? "Change Photo"
                      : "Upload Photo"}
                </button>
                {coverSrc && (
                  <button
                    type="button"
                    aria-label="Remove portrait photo"
                    onClick={() => void handleRemovePhoto()}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                  >
                    <Trash size={13} />
                  </button>
                )}
              </div>
            </div>

            {coverSrc && (
              <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--hairline)] pt-3.5 sm:grid-cols-3">
                <label className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
                  <span className="lbl flex justify-between text-[10px]">
                    <span>Horizontal</span>
                    <span className="mono">{Math.round(meta.photoFocusX)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={meta.photoFocusX}
                    onChange={(e) =>
                      updateMetaField("photoFocusX", Number(e.target.value))
                    }
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
                  <span className="lbl flex justify-between text-[10px]">
                    <span>Vertical</span>
                    <span className="mono">{Math.round(meta.photoFocusY)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={meta.photoFocusY}
                    onChange={(e) =>
                      updateMetaField("photoFocusY", Number(e.target.value))
                    }
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-[var(--muted)]">
                  <span className="lbl flex justify-between text-[10px]">
                    <span>Zoom</span>
                    <span className="mono">{meta.photoZoom.toFixed(1)}×</span>
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={2.2}
                    step={0.05}
                    value={meta.photoZoom}
                    onChange={(e) =>
                      updateMetaField("photoZoom", Number(e.target.value))
                    }
                  />
                </label>
              </div>
            )}

            {/* Archival Cloth Binding Color */}
            <div className="mt-4 border-t border-[var(--hairline)] pt-3.5">
              <span className="lbl text-[10px] text-[var(--muted)]">
                Hardcover Cloth Color
              </span>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {BIRTHDAY_CLOTH_SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    aria-label={`Cloth color ${sw.label}`}
                    onClick={() => handleSelectCloth(sw.color, sw.textColor)}
                    className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                      spineColor.toLowerCase() === sw.color.toLowerCase()
                        ? "border-[var(--ink)] bg-[var(--surface)] font-medium text-[var(--ink)]"
                        : "border-[var(--hairline)] text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-black/10"
                      style={{ backgroundColor: sw.color }}
                    />
                    <span>{sw.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Edition Details */}
          <section className="rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4">
            <h4 className="lbl text-[11px] font-semibold text-[var(--ink)]">
              Birthday Edition Details
            </h4>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="lbl text-[10px] text-[var(--muted)]">
                  Book Title
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={title}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  data-testid="birthday-title-input"
                  className="stationery-input h-9 w-full min-w-0 px-3 text-sm"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="lbl text-[10px] text-[var(--muted)]">
                  Optional Chapter / Age (blank = hidden)
                </span>
                <input
                  type="text"
                  maxLength={24}
                  value={meta.chapterNumber || ""}
                  placeholder="e.g. 28"
                  onChange={(e) =>
                    updateMetaField("chapterNumber", e.target.value)
                  }
                  data-testid="birthday-chapter-input"
                  className="stationery-input h-9 w-full min-w-0 px-3 text-sm"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="lbl text-[10px] text-[var(--muted)]">
                  Edition Subtitle
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={meta.editionSubtitle}
                  onChange={(e) =>
                    updateMetaField("editionSubtitle", e.target.value)
                  }
                  className="stationery-input h-9 w-full min-w-0 px-3 text-sm"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="lbl text-[10px] text-[var(--muted)]">
                  Byline / Author
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={meta.byline}
                  onChange={(e) => updateMetaField("byline", e.target.value)}
                  className="stationery-input h-9 w-full min-w-0 px-3 text-sm"
                />
              </label>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1">
                <span className="lbl text-[10px] text-[var(--muted)]">
                  Spec: Date
                </span>
                <input
                  type="text"
                  maxLength={60}
                  value={meta.specDate}
                  onChange={(e) => updateMetaField("specDate", e.target.value)}
                  className="stationery-input h-9 w-full min-w-0 px-3 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="lbl text-[10px] text-[var(--muted)]">
                  Spec: Edition
                </span>
                <input
                  type="text"
                  maxLength={60}
                  value={meta.specEdition}
                  onChange={(e) =>
                    updateMetaField("specEdition", e.target.value)
                  }
                  className="stationery-input h-9 w-full min-w-0 px-3 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="lbl text-[10px] text-[var(--muted)]">
                  Spec: Genre
                </span>
                <input
                  type="text"
                  maxLength={80}
                  value={meta.specGenre}
                  onChange={(e) => updateMetaField("specGenre", e.target.value)}
                  className="stationery-input h-9 w-full min-w-0 px-3 text-xs"
                />
              </label>
            </div>
          </section>

          {/* Dedication Pull-Quote (Slide 2) */}
          <section className="rounded-2xl border border-[var(--hairline)] bg-[var(--sheet)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="lbl text-[11px] font-semibold text-[var(--ink)]">
                Slide 2 Dedication Pull-Quote
              </h4>
              <div className="flex flex-wrap items-center gap-1.5">
                {BIRTHDAY_STORY_PRESET_QUOTES.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      updateMetaField("dedicationQuote", preset.text)
                    }
                    className="lbl rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 py-1 text-[10px] text-[var(--muted)] hover:border-[var(--ink)] hover:text-[var(--ink)]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={3}
              maxLength={600}
              value={meta.dedicationQuote}
              onChange={(e) =>
                updateMetaField("dedicationQuote", e.target.value)
              }
              className="stationery-input serif mt-2.5 w-full p-3 text-sm leading-relaxed"
            />
          </section>
        </div>
      </div>
    </div>
  );
}
