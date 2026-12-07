"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  DownloadSimple,
  Stamp,
  UploadSimple,
  X
} from "@phosphor-icons/react";
import { BIRTHDAY_CONFIG } from "@/config/birthday";
import type {
  Book,
  JournalPage,
  LibrarySettings,
  ReadingSession
} from "@/types/library";
import {
  addDaysIso,
  computeReadingRecord,
  formatLocalIsoDate,
  type EvaluatedStamp
} from "@/lib/reading-metrics";
import {
  downloadDataUrl,
  formatMinutesCompact,
  renderMemberCardPng,
  renderStampCardPng
} from "@/lib/card-export";
import { ArchivalStampBadge } from "@/components/ArchivalStampBadge";

interface ReadingLogModalProps {
  open: boolean;
  books: Book[];
  journalPages: JournalPage[];
  sessions: ReadingSession[];
  settings: LibrarySettings;
  onClose: () => void;
  onUpdateGoal: (goal: number) => Promise<void>;
  onUpdateOpdsUrl?: (opdsUrl: string) => Promise<void>;
  onOpenBook: (book: Book) => void;
  onBackupRestored: () => Promise<void>;
}

type LedgerTab = "card" | "stamps" | "log";

export function ReadingLogModal({
  open,
  books,
  journalPages,
  sessions,
  settings,
  onClose,
  onUpdateGoal,
  onUpdateOpdsUrl,
  onOpenBook,
  onBackupRestored
}: ReadingLogModalProps) {
  const [tab, setTab] = useState<LedgerTab>("card");
  const [goalDraft, setGoalDraft] = useState(String(settings.yearlyGoal));
  const [savingGoal, setSavingGoal] = useState(false);
  const [opdsDraft, setOpdsDraft] = useState(settings.opdsUrl || "");
  const [savingOpds, setSavingOpds] = useState(false);
  const [opdsNotice, setOpdsNotice] = useState<string | null>(null);
  const [cardTheme, setCardTheme] = useState<"paper" | "night">(settings.theme);
  const [selectedStampId, setSelectedStampId] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    setGoalDraft(String(settings.yearlyGoal));
  }, [settings.yearlyGoal]);

  useEffect(() => {
    setCardTheme(settings.theme);
  }, [settings.theme]);

  useEffect(() => {
    setOpdsDraft(settings.opdsUrl || "");
  }, [settings.opdsUrl]);

  const realBooks = useMemo(
    () => books.filter((b) => !b.isPersonalJournal),
    [books]
  );

  const record = useMemo(
    () => computeReadingRecord(books, journalPages, sessions),
    [books, journalPages, sessions]
  );

  const currentYear = new Date().getFullYear();
  const finishedThisYear = useMemo(
    () =>
      realBooks.filter(
        (b) =>
          b.status === "finished" &&
          (!b.finishedAt || b.finishedAt.startsWith(String(currentYear)))
      ),
    [realBooks, currentYear]
  );

  const physicalCount = realBooks.filter((b) => b.format === "physical").length;
  const kindleCount = realBooks.filter((b) => b.format === "kindle").length;
  const bothCount = realBooks.filter((b) => b.format === "both").length;

  // Build minimalist 84-day (12-week) consistency calendar in local calendar dates (DST-safe)
  const calendarDays = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) {
      const key = s.sessionDate.slice(0, 10);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const todayIso = formatLocalIsoDate();
    const list: Array<{ date: string; count: number }> = [];
    for (let i = 83; i >= 0; i--) {
      const iso = addDaysIso(todayIso, -i);
      list.push({ date: iso, count: counts.get(iso) || 0 });
    }
    return list;
  }, [sessions]);

  const activeDaysLast84 = calendarDays.filter((d) => d.count > 0).length;
  const bookMap = useMemo(
    () => new Map(books.map((b) => [b.id, b])),
    [books]
  );

  if (!open) return null;

  const pctGoal = Math.min(
    100,
    Math.round(
      (finishedThisYear.length / Math.max(1, settings.yearlyGoal)) * 100
    )
  );
  const earnedStampsCount = record.stamps.filter((s) => s.earned).length;
  const glancerStamps = record.stamps.filter((s) => s.tier === "glancer");
  const keeperStamps = record.stamps.filter((s) => s.tier === "keeper");
  const selectedStamp =
    selectedStampId
      ? record.stamps.find((s) => s.id === selectedStampId) ?? null
      : null;

  const handleGoalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Math.max(1, Math.min(365, Number(goalDraft) || 24));
    setSavingGoal(true);
    try {
      await onUpdateGoal(parsed);
    } finally {
      setSavingGoal(false);
    }
  };

  const handleOpdsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateOpdsUrl) return;
    setSavingOpds(true);
    setOpdsNotice(null);
    try {
      await onUpdateOpdsUrl(opdsDraft);
      setOpdsNotice(
        opdsDraft.trim()
          ? "Personal OPDS catalog connected. Add Book search will now check your library too."
          : "Personal OPDS catalog disconnected."
      );
    } catch (err) {
      setOpdsNotice(
        err instanceof Error ? err.message : "Could not save OPDS URL."
      );
    } finally {
      setSavingOpds(false);
    }
  };

  const handleExportMemberCard = () => {
    const url = renderMemberCardPng(
      record,
      BIRTHDAY_CONFIG.recipientName,
      cardTheme
    );
    downloadDataUrl(
      url,
      `endpaper-${BIRTHDAY_CONFIG.recipientName.toLowerCase()}-member-card.png`
    );
  };

  const handleExportStampCard = (stamp: EvaluatedStamp) => {
    const url = renderStampCardPng(
      stamp,
      BIRTHDAY_CONFIG.recipientName,
      cardTheme
    );
    downloadDataUrl(url, `endpaper-stamp-${stamp.id}.png`);
  };

  const handleRestoreFile = async (file: File) => {
    setBackupNotice(null);
    setRestoring(true);
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText);
      const res = await fetch("/api/library/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Restore failed");
      await onBackupRestored();
      const colMsg =
        typeof data.restoredCollections === "number" &&
        data.restoredCollections > 0
          ? `, ${data.restoredCollections} collection(s)`
          : "";
      setBackupNotice(
        `Restored ${data.restoredBooks} book(s)${colMsg}, ${data.restoredPages} journal page(s), and ${data.restoredSessions} reading session(s). Existing items were kept untouched.`
      );
    } catch (err) {
      setBackupNotice(
        err instanceof Error ? err.message : "Could not read backup JSON file."
      );
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div
      data-modal="true"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reading-log-heading"
      className="fixed inset-0 z-[78] flex items-center justify-center bg-black/25 p-2.5 backdrop-blur-xs sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="stationery-card flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-8">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--hairline)] pb-4">
          <div>
            <span className="lbl text-[var(--cobalt)]">Reading Ledger</span>
            <h2
              id="reading-log-heading"
              className="serif mt-1 text-3xl font-normal tracking-[-0.02em]"
            >
              {currentYear} Reading Year
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="lbl box-btn"
            aria-label="Close reading ledger"
          >
            <X size={13} weight="bold" />
            Close
          </button>
        </div>

        {/* Ledger Section Tabs */}
        <div
          role="group"
          aria-label="Reading ledger sections"
          className="mt-4 flex flex-wrap gap-2 border-b border-[var(--hairline)] pb-4"
        >
          {(
            [
              { id: "card", label: "Member Card & Goal" },
              {
                id: "stamps",
                label: `Archival Stamps (${earnedStampsCount}/${record.stamps.length})`
              },
              { id: "log", label: "Sessions & Backup" }
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`lbl h-9 rounded-full border px-4 transition-colors ${
                tab === t.id
                  ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                  : "border-[var(--hairline)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "card" && (
          <>
            {/* Warm Tactile Endpaper Member Card */}
            <section className="border-b border-[var(--hairline)] py-5 sm:py-6">
              <div
                data-testid="member-card"
                className="relative rounded-2xl border border-[var(--hairline)] bg-[var(--surface)] p-4 shadow-xs sm:p-7"
              >
                <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-3">
                  <span className="lbl text-[var(--muted)]">Member Card</span>
                  <span className="mono text-xs text-[var(--muted)]">
                    {record.memberNumber}
                  </span>
                </div>

                <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <span className="lbl text-[var(--cobalt)]">Endpaper</span>
                    <p className="serif mt-1 text-3xl font-normal tracking-[-0.02em]">
                      {BIRTHDAY_CONFIG.recipientName}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="lbl block text-[var(--muted)]">
                      Member since
                    </span>
                    <p className="serif mt-1 text-lg text-[var(--ink)]">
                      {record.memberSince}
                    </p>
                  </div>
                </div>

                {/* 7-day weekly reading circles */}
                <div className="mt-6">
                  <div className="flex items-center justify-between">
                    <span className="lbl text-[var(--muted)]">
                      This week&apos;s streak
                    </span>
                    <span className="mono rounded-full bg-[var(--cobalt-soft)] px-2.5 py-1 text-xs text-[var(--cobalt)]">
                      {record.currentStreakDays} day streak
                    </span>
                  </div>
                  <div
                    data-testid="weekly-streak-grid"
                    className="mt-3 grid grid-cols-7 gap-1 sm:gap-2"
                  >
                    {record.weekDays.map((day) => (
                      <div
                        key={day.isoDate}
                        className="flex flex-col items-center gap-1.5"
                      >
                        <span className="lbl text-[10px] text-[var(--muted)]">
                          {day.label}
                        </span>
                        <span
                          title={`${day.isoDate}${day.active ? " (read)" : ""}`}
                          className={`mono flex h-8 w-8 items-center justify-center rounded-full border text-xs sm:h-9 sm:w-9 ${
                            day.active
                              ? "border-transparent bg-[var(--sage)] text-white"
                              : day.isToday
                                ? "border-transparent bg-[var(--cobalt)] text-white"
                                : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)]"
                          }`}
                        >
                          {day.dayNum}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Lifetime reading record */}
                <div className="mt-6 grid grid-cols-3 gap-2.5 pt-2 text-center">
                  <div className="rounded-xl bg-[var(--sheet)] px-2 py-3">
                    <p className="serif text-3xl font-normal">
                      {record.booksFinished}
                    </p>
                    <span className="lbl text-[10px] text-[var(--muted)]">
                      Finished
                    </span>
                  </div>
                  <div className="rounded-xl bg-[var(--sheet)] px-2 py-3">
                    <p className="serif text-3xl font-normal">
                      {record.totalPagesRead.toLocaleString("en-US")}
                    </p>
                    <span className="lbl text-[10px] text-[var(--muted)]">
                      Pages
                    </span>
                  </div>
                  <div className="rounded-xl bg-[var(--sheet)] px-2 py-3">
                    <p className="serif text-3xl font-normal">
                      {formatMinutesCompact(record.totalMinutesRead)}
                    </p>
                    <span className="lbl text-[10px] text-[var(--muted)]">
                      Read time
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--hairline)] pt-4">
                  <div className="mono flex flex-wrap gap-3 text-[11px] text-[var(--muted)]">
                    <span>Avg/day: {record.avgMinutesPerDay}m</span>
                    {record.pagesPerHour !== null && (
                      <span>Pace: {record.pagesPerHour} pages/hr</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex overflow-hidden rounded-full border border-[var(--hairline)] bg-[var(--sheet)] p-0.5">
                      {(["paper", "night"] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setCardTheme(t)}
                          className={`lbl px-2 py-1 text-[9px] ${
                            cardTheme === t
                              ? "bg-[var(--ink)] text-[var(--paper)]"
                              : "text-[var(--muted)]"
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleExportMemberCard}
                      className="lbl box-btn box-btn-cobalt h-7 px-2.5"
                    >
                      <DownloadSimple size={12} />
                      SAVE CARD PNG
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Yearly Goal Bar */}
            <section className="border-b border-[var(--hairline)] py-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <span className="lbl text-[var(--muted)]">
                    ANNUAL READING GOAL
                  </span>
                  <p className="serif mt-1.5 text-3xl font-normal">
                    <span className="mono">{finishedThisYear.length}</span>{" "}
                    <span className="text-xl text-[var(--muted)]">
                      of {settings.yearlyGoal} books finished
                    </span>
                  </p>
                </div>
                <form
                  onSubmit={handleGoalSubmit}
                  className="flex items-center gap-2"
                >
                  <label
                    className="lbl text-[var(--muted)]"
                    htmlFor="goal-input"
                  >
                    TARGET
                  </label>
                  <input
                    id="goal-input"
                    type="number"
                    min={1}
                    max={365}
                    value={goalDraft}
                    onChange={(e) => setGoalDraft(e.target.value)}
                    className="mono h-8 w-16 border border-[var(--hairline)] bg-[var(--surface)] px-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={savingGoal}
                    className="lbl box-btn h-8 px-2.5"
                  >
                    <Check size={11} weight="bold" />
                    SET
                  </button>
                </form>
              </div>

              <div className="mt-4 h-2 w-full bg-[var(--hairline)]">
                <div
                  className="h-full bg-[var(--cobalt)] transition-all duration-300"
                  style={{ width: `${pctGoal}%` }}
                />
              </div>

              <div className="mt-4 flex flex-wrap gap-6 text-xs text-[var(--muted)]">
                <span>
                  Physical:{" "}
                  <strong className="mono text-[var(--ink)]">
                    {physicalCount}
                  </strong>
                </span>
                <span>
                  Kindle:{" "}
                  <strong className="mono text-[var(--ink)]">
                    {kindleCount}
                  </strong>
                </span>
                <span>
                  Both:{" "}
                  <strong className="mono text-[var(--ink)]">
                    {bothCount}
                  </strong>
                </span>
                <span>
                  Reading now:{" "}
                  <strong className="mono text-[var(--ink)]">
                    {realBooks.filter((b) => b.status === "reading").length}
                  </strong>
                </span>
              </div>
            </section>

            {/* Minimalist 12-week reading consistency calendar */}
            <section className="pt-6">
              <div className="flex items-center justify-between">
                <span className="lbl text-[var(--muted)]">
                  12-WEEK READING CONSISTENCY
                </span>
                <span className="mono text-xs text-[var(--cobalt)]">
                  {activeDaysLast84} active reading days
                </span>
              </div>
              <div className="mt-3 grid grid-cols-12 gap-1.5 sm:grid-cols-[repeat(21,minmax(0,1fr))]">
                {calendarDays.map((day) => (
                  <div
                    key={day.date}
                    title={`${day.date}: ${day.count} session${day.count === 1 ? "" : "s"}`}
                    className="aspect-square border border-[var(--hairline)]"
                    style={{
                      backgroundColor:
                        day.count === 0
                          ? "transparent"
                          : day.count === 1
                            ? "var(--cobalt)"
                            : "var(--ink)",
                      opacity: day.count === 0 ? 0.55 : day.count === 1 ? 0.65 : 1
                    }}
                  />
                ))}
              </div>
            </section>
          </>
        )}

        {tab === "stamps" && (
          <div className="space-y-6 pt-5" data-testid="archival-stamps-panel">
            <div>
              <div className="flex items-center gap-2">
                <Stamp size={15} className="text-[var(--cobalt)]" />
                <span className="lbl text-[var(--cobalt)]">
                  TIER I · GLANCER
                </span>
              </div>
              <p className="serif mt-1 text-sm text-[var(--muted)]">
                First marks stamped on your reading record as you begin your
                shelf and journal.
              </p>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {glancerStamps.map((st) => (
                  <ArchivalStampBadge
                    key={st.id}
                    stamp={st}
                    selected={selectedStamp?.id === st.id}
                    onSelect={(chosen) => setSelectedStampId(chosen.id)}
                  />
                ))}
              </div>
            </div>

            <div>
              <span className="lbl text-[var(--cobalt)]">TIER II · KEEPER</span>
              <p className="serif mt-1 text-sm text-[var(--muted)]">
                Earned through steady habits, saved passages, and a growing
                personal library.
              </p>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {keeperStamps.map((st) => (
                  <ArchivalStampBadge
                    key={st.id}
                    stamp={st}
                    selected={selectedStamp?.id === st.id}
                    onSelect={(chosen) => setSelectedStampId(chosen.id)}
                  />
                ))}
              </div>
            </div>

            {selectedStamp && (
              <div className="flex flex-wrap items-center justify-between gap-3 border border-[var(--rule)] bg-[var(--surface)] p-4">
                <div>
                  <p className="serif text-lg">{selectedStamp.title}</p>
                  <p className="text-xs text-[var(--muted)]">
                    {selectedStamp.requirement}
                    {selectedStamp.earnedDate
                      ? ` · Stamped ${selectedStamp.earnedDate}`
                      : " · Not unlocked yet"}
                  </p>
                </div>
                {selectedStamp.earned && (
                  <button
                    type="button"
                    onClick={() => handleExportStampCard(selectedStamp)}
                    className="lbl box-btn box-btn-cobalt"
                  >
                    <DownloadSimple size={12} />
                    SAVE STAMP PNG
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {tab === "log" && (
          <div className="space-y-6 pt-5">
            {/* Personal OPDS Library Connector (Calibre-Web / Kavita / Komga) */}
            {onUpdateOpdsUrl && (
              <section className="rounded-2xl border border-[var(--hairline)] bg-[var(--surface)] p-4 sm:p-5">
                <span className="lbl text-[var(--sage)]">
                  Personal OPDS Library (Calibre-Web / Kavita)
                </span>
                <p className="serif mt-1 text-sm text-[var(--muted)]">
                  Optional: connect your own self-hosted OPDS catalog URL so Add
                  Book search can pull Mila&apos;s personal EPUB and PDF files
                  straight into the built-in reader.
                </p>
                <form
                  onSubmit={handleOpdsSubmit}
                  className="mt-3 flex flex-wrap items-center gap-2"
                >
                  <input
                    type="url"
                    value={opdsDraft}
                    onChange={(e) => setOpdsDraft(e.target.value)}
                    placeholder="https://books.example.com/opds/search?query={searchTerms}"
                    className="stationery-input h-10 w-full min-w-0 bg-[var(--sheet)] px-3.5 text-xs sm:min-w-[220px] sm:flex-1"
                    aria-label="Personal OPDS feed URL"
                  />
                  <button
                    type="submit"
                    disabled={savingOpds}
                    className="lbl box-btn box-btn-sage h-10 px-4"
                  >
                    <Check size={12} weight="bold" />
                    {savingOpds ? "Saving..." : "Save OPDS"}
                  </button>
                </form>
                {opdsNotice && (
                  <p className="mt-2.5 text-xs text-[var(--ink)]">
                    {opdsNotice}
                  </p>
                )}
              </section>
            )}

            {/* JSON Backup & Restore */}
            <section className="rounded-2xl border border-[var(--hairline)] bg-[var(--surface)] p-4 sm:p-5">
              <span className="lbl text-[var(--cobalt)]">
                Offline Backup & Restore
              </span>
              <p className="serif mt-1 text-sm text-[var(--muted)]">
                Export your entire library, typed journals, pen strokes, margin
                notes, quotes, and reading history as one JSON file.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <a
                  href="/api/library/export"
                  download
                  className="lbl box-btn box-btn-cobalt"
                >
                  <DownloadSimple size={12} />
                  DOWNLOAD BACKUP JSON
                </a>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void handleRestoreFile(f);
                  }}
                />
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => restoreInputRef.current?.click()}
                  className="lbl box-btn"
                >
                  <UploadSimple size={12} />
                  {restoring ? "RESTORING..." : "RESTORE BACKUP JSON"}
                </button>
              </div>
              {backupNotice && (
                <p className="mt-3 text-xs text-[var(--ink)]">{backupNotice}</p>
              )}
            </section>

            {/* Recent Reading Sessions */}
            <section>
              <span className="lbl text-[var(--muted)]">
                RECENT READING LOG
              </span>
              {sessions.length === 0 ? (
                <p className="serif mt-3 text-base text-[var(--muted)]">
                  Start a reading timer or update progress on any book to record
                  your reading sessions here.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-[var(--hairline)]">
                  {sessions.slice(0, 12).map((s) => {
                    const book = bookMap.get(s.bookId);
                    const mins = s.durationSeconds
                      ? Math.max(1, Math.round(s.durationSeconds / 60))
                      : 0;
                    return (
                      <li
                        key={s.id}
                        className="flex items-center justify-between gap-3 py-2.5 text-sm"
                      >
                        <div className="min-w-0">
                          <button
                            type="button"
                            disabled={!book}
                            onClick={() => {
                              if (book) {
                                onClose();
                                onOpenBook(book);
                              }
                            }}
                            className="serif block max-w-full truncate text-left text-base hover:text-[var(--cobalt)]"
                          >
                            {book?.title || "Book"}
                          </button>
                          {s.note && (
                            <p className="text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
                              {s.note}
                            </p>
                          )}
                        </div>
                        <div className="mono shrink-0 text-right text-xs text-[var(--muted)]">
                          <span>
                            {s.pagesDelta > 0
                              ? `+${s.pagesDelta}p`
                              : s.percentDelta > 0
                                ? `+${s.percentDelta}%`
                                : "Logged"}
                          </span>
                          {mins > 0 && (
                            <span className="ml-2 text-[var(--cobalt)]">
                              {mins}m
                            </span>
                          )}
                          <span className="ml-2">{s.sessionDate}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
