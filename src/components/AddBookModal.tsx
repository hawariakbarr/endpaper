"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpenText,
  Camera,
  CaretDown,
  Check,
  FileText,
  MagnifyingGlass,
  PlugsConnected,
  Sparkle,
  UploadSimple,
  X
} from "@phosphor-icons/react";
import type {
  Book,
  BookFormat,
  BookGenre,
  BookSearchCandidate,
  BookStatus,
  Collection,
  CsvImportedBook,
  EbookAttachJobSnapshot,
  EbookMatch,
  KindleImportBook
} from "@/types/library";
import {
  BOOK_GENRES,
  inferGenreFromRawSubjects
} from "@/lib/categorization";
import { CollectionChecklist } from "@/components/CollectionChecklist";
import { DownloadProgressBar } from "@/components/DownloadProgressBar";
import { ARCHIVAL_SPINE_SWATCHES, deterministicSpineColor } from "@/lib/spine";
import { extractClosestArchivalSwatch } from "@/lib/color-extract";
import {
  formatDownloadMetricsLine,
  formatStageLabel
} from "@/lib/download-format";
import {
  formatAttachJobStatus,
  startAttachJobPoll
} from "@/lib/ebook-attach-poll";
import {
  isUploadAbortError,
  uploadFormDataWithProgress,
  type UploadProgressSnapshot
} from "@/lib/upload-xhr";
import { UploadProgressCard } from "@/components/UploadProgressCard";
import { languageDisplayName } from "@/lib/language";

interface AddBookModalProps {
  open: boolean;
  aiConfigured: boolean;
  pdfConversionEnabled?: boolean;
  collections: Collection[];
  opdsUrl?: string;
  onUpdateOpdsUrl: (opdsUrl: string) => Promise<void>;
  onCreateCollection: (input: {
    name: string;
    color?: string;
  }) => Promise<Collection>;
  onClose: () => void;
  onBookCreated: (book: Book) => void;
  onBookUpdated?: (book: Book) => void;
  onContinueAttachInBackground?: (
    job: EbookAttachJobSnapshot,
    bookTitle: string
  ) => void;
  onForegroundAttachStarted?: (jobId: string) => void;
  onForegroundAttachFinished?: (jobId: string) => void;
  onConversionQueued?: () => void;
  onKindleImported: () => Promise<void>;
}

type IntakeTab = "search" | "personal" | "upload" | "manual";

const EBOOK_SOURCE_PROVENANCE_NOTE: Partial<
  Record<EbookMatch["source"], { name: string; note: string }>
> = {
  oceanofpdf: {
    name: "OceanofPDF",
    note: "aggregator — verify edition"
  }
};

function formatEbookProvenanceLabel(source: EbookMatch["source"]): string | null {
  const entry = EBOOK_SOURCE_PROVENANCE_NOTE[source];
  return entry ? `${entry.name} — ${entry.note}` : null;
}

export function AddBookModal({
  open,
  aiConfigured,
  pdfConversionEnabled = false,
  collections,
  opdsUrl,
  onUpdateOpdsUrl,
  onCreateCollection,
  onClose,
  onBookCreated,
  onBookUpdated,
  onContinueAttachInBackground,
  onForegroundAttachStarted,
  onForegroundAttachFinished,
  onConversionQueued,
  onKindleImported
}: AddBookModalProps) {
  const [tab, setTab] = useState<IntakeTab>("search");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<BookSearchCandidate[]>([]);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Collapsible Personal OPDS helper right inside Search tab
  const [opdsPanelOpen, setOpdsPanelOpen] = useState(false);
  const [opdsDraft, setOpdsDraft] = useState(opdsUrl || "");
  const [savingOpds, setSavingOpds] = useState(false);
  const [opdsNotice, setOpdsNotice] = useState<string | null>(null);

  // Personal Calibre-Web OPDS catalog browser state
  const [personalItems, setPersonalItems] = useState<EbookMatch[]>([]);
  const [personalLoading, setPersonalLoading] = useState(false);
  const [personalFilter, setPersonalFilter] = useState("");
  const [personalReloadNonce, setPersonalReloadNonce] = useState(0);

  useEffect(() => {
    setOpdsDraft(opdsUrl || "");
    if (!opdsUrl?.trim() && tab === "personal") {
      setTab("search");
    }
  }, [opdsUrl, tab]);

  useEffect(() => {
    if (!open || tab !== "personal" || !opdsUrl?.trim()) return;
    let alive = true;
    setPersonalLoading(true);
    fetch("/api/books/opds")
      .then((r) => r.json())
      .then((data: { items?: EbookMatch[] }) => {
        if (!alive) return;
        setPersonalItems(Array.isArray(data.items) ? data.items : []);
      })
      .catch(() => {
        if (!alive) return;
        setPersonalItems([]);
      })
      .finally(() => {
        if (alive) setPersonalLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, tab, opdsUrl, personalReloadNonce]);

  const filteredPersonalItems = useMemo(() => {
    const q = personalFilter.trim().toLowerCase();
    if (!q) return personalItems;
    return personalItems.filter((item) => {
      const title = (item.title || "").toLowerCase();
      const authors = (item.authors || []).join(" ").toLowerCase();
      const lang = (
        languageDisplayName(item.language) ||
        item.language ||
        ""
      ).toLowerCase();
      return title.includes(q) || authors.includes(q) || lang.includes(q);
    });
  }, [personalItems, personalFilter]);

  // Selected candidate review before adding to shelf
  const [draft, setDraft] = useState<{
    title: string;
    subtitle: string;
    authors: string;
    synopsis: string;
    publishedYear: string;
    pageCount: string;
    isbn: string;
    categories: string;
    genre: BookGenre;
    collectionIds: string[];
    coverUrl: string;
    spineColor: string;
    status: BookStatus;
    format: BookFormat;
    source: Book["source"];
    ebookMatches?: EbookMatch[];
    selectedRemoteEbook?: EbookMatch | null;
    attachLocalEbook?: boolean;
    autoConvertPdf?: boolean;
  } | null>(null);

  // Uploaded EPUB/PDF kept in memory so saving the book also attaches it to the built-in reader
  const [pendingLocalEbook, setPendingLocalEbook] = useState<File | null>(null);

  // Kindle clippings batch preview
  const [kindleBooks, setKindleBooks] = useState<KindleImportBook[]>([]);
  const [selectedKindleKeys, setSelectedKindleKeys] = useState<Set<number>>(
    new Set()
  );

  // Goodreads / StoryGraph CSV batch preview
  const [csvBooks, setCsvBooks] = useState<CsvImportedBook[]>([]);
  const [csvPlatform, setCsvPlatform] = useState<"goodreads" | "storygraph">(
    "goodreads"
  );
  const [selectedCsvKeys, setSelectedCsvKeys] = useState<Set<number>>(new Set());

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cancellingAttach, setCancellingAttach] = useState(false);
  const [parseUpload, setParseUpload] = useState<{
    fileName: string;
    progress: UploadProgressSnapshot;
  } | null>(null);
  const [localUpload, setLocalUpload] = useState<{
    book: Book;
    fileName: string;
    progress: UploadProgressSnapshot;
  } | null>(null);
  const [activeAttachJob, setActiveAttachJob] = useState<{
    job: EbookAttachJobSnapshot;
    book: Book;
    sourceLabel?: string;
  } | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [languageFilter, setLanguageFilter] = useState<string>("all");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const manualCoverRef = useRef<HTMLInputElement>(null);
  const parseAbortRef = useRef<AbortController | null>(null);
  const localUploadAbortRef = useRef<AbortController | null>(null);
  const closedByUserRef = useRef(false);
  const resetAndCloseRef = useRef<() => void>(() => {});
  const closeCleanlyRef = useRef<() => void>(() => {});
  const onBookUpdatedRef = useRef(onBookUpdated);
  onBookUpdatedRef.current = onBookUpdated;
  const onForegroundAttachFinishedRef = useRef(onForegroundAttachFinished);
  onForegroundAttachFinishedRef.current = onForegroundAttachFinished;

  const availableLanguages = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const m of draft?.ebookMatches ?? []) {
      if (m.language && !seen.has(m.language)) {
        seen.add(m.language);
        list.push(m.language);
      }
    }
    return list;
  }, [draft?.ebookMatches]);

  const visibleMatches = useMemo(() => {
    const matches = draft?.ebookMatches ?? [];
    if (languageFilter === "all") return matches;
    return matches.filter((m) => m.language === languageFilter);
  }, [draft?.ebookMatches, languageFilter]);

  useEffect(() => {
    if (
      languageFilter !== "all" &&
      draft?.selectedRemoteEbook &&
      draft.selectedRemoteEbook.language !== languageFilter
    ) {
      setDraft((prev) => (prev ? { ...prev, selectedRemoteEbook: null } : prev));
    }
  }, [languageFilter, draft?.selectedRemoteEbook]);

  const activeAttachIsTerminal =
    activeAttachJob?.job.status === "completed" ||
    activeAttachJob?.job.status === "failed" ||
    activeAttachJob?.job.status === "cancelled";

  // Poll active async attach job (500ms downloading/saving, 1500ms queued/countdown)
  useEffect(() => {
    if (!activeAttachJob || activeAttachIsTerminal) return;
    const { book, job: initialJob } = activeAttachJob;

    const tickTimer = window.setInterval(() => {
      setClockNow(Date.now());
    }, 1000);

    const stopPoll = startAttachJobPoll(book.id, initialJob.id, {
      initialStatus: initialJob.status,
      onUpdate: (latest) =>
        setActiveAttachJob((prev) =>
          prev && prev.job.id === latest.id ? { ...prev, job: latest } : prev
        ),
      onCompleted: (latest) => {
        onForegroundAttachFinishedRef.current?.(latest.id);
        if (latest.book) onBookUpdatedRef.current?.(latest.book);
        closeCleanlyRef.current();
      },
      onCancelled: (latest) => {
        onForegroundAttachFinishedRef.current?.(latest.id);
        setCancellingAttach(false);
        setActiveAttachJob((prev) =>
          prev && prev.job.id === latest.id ? { ...prev, job: latest } : prev
        );
      },
      onFailed: (message) => {
        onForegroundAttachFinishedRef.current?.(initialJob.id);
        setActiveAttachJob(null);
        setDraft(null);
        setError(message);
      },
      timeoutMessage:
        "Book saved to shelf, but the remote ebook download timed out. You can attach a file from the Read tab.",
      fallbackErrorMessage:
        "Book saved to shelf, but fetching the remote ebook failed. You can attach a file from the Read tab."
    });

    return () => {
      stopPoll();
      window.clearInterval(tickTimer);
    };
  }, [activeAttachJob?.job.id, activeAttachJob?.book.id, activeAttachIsTerminal]);

  useEffect(() => {
    if (!open) return;
    closedByUserRef.current = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") resetAndCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    return () => {
      parseAbortRef.current?.abort();
      parseAbortRef.current = null;
      localUploadAbortRef.current?.abort();
      localUploadAbortRef.current = null;
    };
  }, []);

  if (!open) return null;

  const closeCleanly = () => {
    setCancellingAttach(false);
    closedByUserRef.current = true;
    parseAbortRef.current?.abort();
    parseAbortRef.current = null;
    localUploadAbortRef.current?.abort();
    localUploadAbortRef.current = null;
    setUploading(false);
    setParseUpload(null);
    setLocalUpload(null);
    setSaving(false);
    setActiveAttachJob(null);
    setError(null);
    setSearchNote(null);
    setLanguageFilter("all");
    setDraft(null);
    setPendingLocalEbook(null);
    setKindleBooks([]);
    setCsvBooks([]);
    onClose();
  };
  closeCleanlyRef.current = closeCleanly;

  const resetAndClose = () => {
    if (
      activeAttachJob &&
      activeAttachJob.job.status !== "completed" &&
      activeAttachJob.job.status !== "failed" &&
      activeAttachJob.job.status !== "cancelled"
    ) {
      onContinueAttachInBackground?.(
        activeAttachJob.job,
        activeAttachJob.book.title
      );
    }
    closeCleanly();
  };
  resetAndCloseRef.current = resetAndClose;

  const handleCancelAttachJob = async () => {
    if (!activeAttachJob || cancellingAttach) return;
    const { book, job } = activeAttachJob;
    setCancellingAttach(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/books/${encodeURIComponent(book.id)}/ebook?jobId=${encodeURIComponent(job.id)}`,
        { method: "DELETE" }
      );
      const data = (await res.json().catch(() => ({}))) as {
        job?: EbookAttachJobSnapshot;
        error?: string;
      };
      if (!res.ok || !data.job) {
        throw new Error(data.error || "Could not cancel ebook download.");
      }
      setActiveAttachJob((prev) =>
        prev && prev.job.id === data.job!.id
          ? { ...prev, job: data.job! }
          : prev
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not cancel ebook download."
      );
    } finally {
      setCancellingAttach(false);
    }
  };

  const selectCandidateForReview = (
    c: BookSearchCandidate,
    source: Book["source"] = "ai_search",
    localFile: File | null = null
  ) => {
    setLanguageFilter("all");
    if (!localFile) {
      setPendingLocalEbook(null);
    }
    const auto = deterministicSpineColor(`${c.title}-${c.authors.join(",")}`);
    const firstMatch = c.ebookMatches?.[0] ?? null;
    const mappedGenre =
      c.genre ||
      inferGenreFromRawSubjects(c.categories, {
        title: c.title,
        authors: c.authors
      });
    setDraft({
      title: c.title,
      subtitle: c.subtitle || "",
      authors: c.authors.join(", "),
      synopsis: c.synopsis || "",
      publishedYear: c.publishedYear ? String(c.publishedYear) : "",
      pageCount: c.pageCount ? String(c.pageCount) : "",
      isbn: c.isbn || "",
      categories: c.categories.join(", "),
      genre: mappedGenre,
      collectionIds: [],
      coverUrl: c.coverUrl || "",
      spineColor: auto.spineColor,
      status: "want_to_read",
      format:
        source === "epub" || source === "pdf" || firstMatch ? "kindle" : "physical",
      source,
      ebookMatches: c.ebookMatches,
      selectedRemoteEbook: localFile ? null : firstMatch,
      attachLocalEbook: Boolean(localFile)
    });

    if (c.coverUrl) {
      void extractClosestArchivalSwatch(c.coverUrl).then((swatch) => {
        if (!swatch) return;
        setDraft((prev) =>
          prev && prev.coverUrl === c.coverUrl
            ? { ...prev, spineColor: swatch }
            : prev
        );
      });
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setError(null);
    setSearchNote(null);
    setSearching(true);
    try {
      const res = await fetch("/api/books/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: query.trim() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search failed");
      setCandidates(data.candidates || []);
      if (data.aiNote) {
        setSearchNote(data.aiNote);
      } else if ((data.candidates || []).length === 0) {
        setSearchNote(
          "No matching books found. Try another spelling or switch to Manual Entry."
        );
      } else if (!aiConfigured) {
        setSearchNote(
          "Matched directly via Google Books & Open Library (set 9router API env for fuzzy AI matching)."
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not search books.");
    } finally {
      setSearching(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    parseAbortRef.current?.abort();
    const controller = new AbortController();
    parseAbortRef.current = controller;
    closedByUserRef.current = false;

    setError(null);
    setSearchNote(null);
    setKindleBooks([]);
    setCsvBooks([]);
    setUploading(true);
    setParseUpload({
      fileName: file.name,
      progress: {
        loadedBytes: 0,
        totalBytes: file.size > 0 ? file.size : null,
        percent: file.size > 0 ? 0 : null,
        speedBytesPerSec: null
      }
    });
    try {
      const form = new FormData();
      form.append("file", file);
      const data = await uploadFormDataWithProgress<{
        kind?: string;
        platform?: string;
        csvBooks?: CsvImportedBook[];
        kindleBooks?: KindleImportBook[];
        candidates?: BookSearchCandidate[];
        note?: string;
        error?: string;
      }>({
        url: "/api/books/parse-file",
        formData: form,
        signal: controller.signal,
        onProgress: (progress) => {
          setParseUpload((prev) => (prev ? { ...prev, progress } : prev));
        }
      });

      if (data.kind === "library_csv") {
        const list = (data.csvBooks || []) as CsvImportedBook[];
        setCsvBooks(list);
        setCsvPlatform(
          data.platform === "storygraph" ? "storygraph" : "goodreads"
        );
        setSelectedCsvKeys(new Set(list.map((_, i) => i)));
        setSearchNote(
          `Found ${list.length} book(s) in your ${data.platform === "storygraph" ? "StoryGraph" : "Goodreads"} CSV export. Existing titles on your shelf will be skipped.`
        );
      } else if (data.kind === "kindle_clippings") {
        const list = (data.kindleBooks || []) as KindleImportBook[];
        setKindleBooks(list);
        setSelectedKindleKeys(new Set(list.map((_, i) => i)));
        setSearchNote(
          `Found ${list.length} books with Kindle highlights. Choose which to import.`
        );
      } else {
        const list = (data.candidates || []) as BookSearchCandidate[];
        setCandidates(list);
        if (data.note) setSearchNote(data.note);
        if (list.length > 0) {
          const src: Book["source"] =
            data.kind === "epub"
              ? "epub"
              : data.kind === "pdf"
                ? "pdf"
                : "cover_photo";
          const isReadableEbook = data.kind === "epub" || data.kind === "pdf";
          setPendingLocalEbook(isReadableEbook ? file : null);
          selectCandidateForReview(list[0], src, isReadableEbook ? file : null);
        }
      }
    } catch (err) {
      if (isUploadAbortError(err)) {
        if (!closedByUserRef.current) {
          setError(null);
          setSearchNote("Upload cancelled.");
        }
      } else if (!closedByUserRef.current) {
        setError(err instanceof Error ? err.message : "Upload failed");
      }
    } finally {
      if (parseAbortRef.current === controller) {
        parseAbortRef.current = null;
      }
      setParseUpload(null);
      setUploading(false);
    }
  };

  const handleManualCoverPick = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && draft) {
        const dataUrl = reader.result;
        setDraft({ ...draft, coverUrl: dataUrl });
        void extractClosestArchivalSwatch(dataUrl).then((swatch) => {
          if (!swatch) return;
          setDraft((prev) =>
            prev && prev.coverUrl === dataUrl
              ? { ...prev, spineColor: swatch }
              : prev
          );
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCommitBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !draft.title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const authors = draft.authors
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean);
      const categories = draft.categories
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);

      const res = await fetch("/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title.trim(),
          subtitle: draft.subtitle.trim() || undefined,
          authors: authors.length ? authors : ["Unknown Author"],
          synopsis: draft.synopsis.trim(),
          publishedYear: draft.publishedYear
            ? Number(draft.publishedYear)
            : undefined,
          pageCount: draft.pageCount ? Number(draft.pageCount) : undefined,
          isbn: draft.isbn.trim() || undefined,
          categories,
          genre: draft.genre,
          collectionIds: draft.collectionIds,
          coverUrl: draft.coverUrl.trim() || undefined,
          spineColor: draft.spineColor,
          status: draft.status,
          format: draft.format,
          progressMode: draft.format === "kindle" ? "percent" : "pages",
          currentPage: 0,
          percentComplete: 0,
          source: draft.source,
          ...(draft.selectedRemoteEbook?.language
            ? { language: draft.selectedRemoteEbook.language }
            : {})
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save book");
      let finalBook: Book = data.book;

      // Attach uploaded local EPUB/PDF or selected open-access/OPDS ebook to the built-in iPad reader
      let attachWarning: string | null = null;
      if (draft.attachLocalEbook && pendingLocalEbook) {
        localUploadAbortRef.current?.abort();
        const controller = new AbortController();
        localUploadAbortRef.current = controller;
        closedByUserRef.current = false;
        setLocalUpload({
          book: finalBook,
          fileName: pendingLocalEbook.name,
          progress: {
            loadedBytes: 0,
            totalBytes:
              pendingLocalEbook.size > 0 ? pendingLocalEbook.size : null,
            percent: pendingLocalEbook.size > 0 ? 0 : null,
            speedBytesPerSec: null
          }
        });
        try {
          const ebForm = new FormData();
          ebForm.append("file", pendingLocalEbook);
          const isLocalPdf = pendingLocalEbook.name
            .toLowerCase()
            .endsWith(".pdf");
          const shouldConvertLocalPdf =
            isLocalPdf &&
            pdfConversionEnabled &&
            (draft.autoConvertPdf ?? draft.genre !== "Manga and Comics");
          if (shouldConvertLocalPdf) {
            ebForm.append("autoConvert", "true");
          }
          const ebData = await uploadFormDataWithProgress<{
            book?: Book;
            conversionJob?: unknown;
            error?: string;
          }>({
            url: `/api/books/${encodeURIComponent(finalBook.id)}/ebook`,
            formData: ebForm,
            signal: controller.signal,
            onProgress: (progress) => {
              setLocalUpload((prev) => (prev ? { ...prev, progress } : prev));
            }
          });
          if (ebData.book) {
            finalBook = ebData.book;
            if (ebData.conversionJob) {
              onConversionQueued?.();
            }
          } else {
            attachWarning =
              ebData.error ||
              "Book saved to shelf, but attaching the ebook file failed. You can attach it from the Read tab.";
          }
        } catch (err) {
          if (isUploadAbortError(err)) {
            attachWarning =
              "Book saved to shelf, but the ebook upload was cancelled. You can attach a file from the Read tab.";
          } else {
            attachWarning =
              (err instanceof Error && err.message) ||
              "Book saved to shelf, but attaching the ebook file failed. You can attach it from the Read tab.";
          }
        } finally {
          if (localUploadAbortRef.current === controller) {
            localUploadAbortRef.current = null;
          }
          setLocalUpload(null);
        }
      } else if (draft.selectedRemoteEbook) {
        try {
          const downloadUrl = draft.selectedRemoteEbook.downloadUrl;
          const connectorSource =
            draft.selectedRemoteEbook.source === "oceanofpdf"
              ? "oceanofpdf"
              : downloadUrl.startsWith("zlib:")
                ? "zlib"
                : downloadUrl.startsWith("welib:")
                  ? "welib"
                  : downloadUrl.startsWith("libgen:")
                    ? "libgen"
                    : undefined;
          const ebRes = await fetch(
            `/api/books/${encodeURIComponent(finalBook.id)}/ebook`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                remoteUrl: connectorSource ? undefined : downloadUrl,
                ...(connectorSource
                  ? { source: connectorSource, sourceRef: downloadUrl }
                  : {}),
                format: draft.selectedRemoteEbook.format,
                sourceLabel: draft.selectedRemoteEbook.label,
                fileName: `${finalBook.title}.${draft.selectedRemoteEbook.format}`,
                ...(draft.selectedRemoteEbook.format === "pdf"
                  ? {
                      autoConvert:
                        pdfConversionEnabled &&
                        (draft.autoConvertPdf ??
                          draft.genre !== "Manga and Comics")
                    }
                  : {}),
                ...(draft.selectedRemoteEbook.language
                  ? { language: draft.selectedRemoteEbook.language }
                  : {})
              })
            }
          );
          const ebData = (await ebRes.json().catch(() => ({}))) as {
            book?: Book;
            job?: EbookAttachJobSnapshot;
            error?: string;
          };
          if (ebRes.status === 202 && ebData.job) {
            onForegroundAttachStarted?.(ebData.job.id);
            onBookCreated(finalBook);
            setActiveAttachJob({
              job: ebData.job,
              book: finalBook,
              sourceLabel: draft.selectedRemoteEbook.label
            });
            setClockNow(Date.now());
            return;
          }
          if (ebRes.ok && ebData.book) {
            finalBook = ebData.book;
          } else {
            attachWarning =
              ebData.error ||
              "Book saved to shelf, but fetching the remote ebook failed. You can attach a file from the Read tab.";
          }
        } catch {
          attachWarning =
            "Book saved to shelf, but fetching the remote ebook failed. You can attach a file from the Read tab.";
        }
      }

      onBookCreated(finalBook);
      if (closedByUserRef.current) {
        return;
      }
      if (attachWarning) {
        setDraft(null);
        setPendingLocalEbook(null);
        setError(attachWarning);
      } else {
        resetAndClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add book");
    } finally {
      setSaving(false);
    }
  };

  const handleImportSelectedKindle = async () => {
    const chosen = kindleBooks.filter((_, i) => selectedKindleKeys.has(i));
    if (chosen.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/books/import-kindle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ books: chosen })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Kindle import failed");
      await onKindleImported();
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kindle import failed");
    } finally {
      setSaving(false);
    }
  };

  const handleImportSelectedCsv = async () => {
    const chosen = csvBooks.filter((_, i) => selectedCsvKeys.has(i));
    if (chosen.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const BATCH_SIZE = 250;
      for (let i = 0; i < chosen.length; i += BATCH_SIZE) {
        const batch = chosen.slice(i, i + BATCH_SIZE);
        const res = await fetch("/api/books/import-csv", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ books: batch })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "CSV import failed");
      }
      await onKindleImported();
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSV import failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-modal="true"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-book-heading"
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/25 p-3 backdrop-blur-xs sm:p-6 [@media(max-height:500px)]:p-2"
      onClick={(e) => {
        if (e.target === e.currentTarget) resetAndClose();
      }}
    >
      <div className="stationery-card flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden [@media(max-height:500px)]:max-h-[95dvh]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--hairline)] px-4 py-3.5 sm:px-6 sm:py-4 [@media(max-height:500px)]:py-2">
          <div className="min-w-0">
            <span className="lbl text-[var(--cobalt)]">Catalog Intake</span>
            <h2
              id="add-book-heading"
              className="serif mt-1 text-xl font-normal tracking-[-0.02em] sm:text-2xl [@media(max-height:500px)]:mt-0.5 [@media(max-height:500px)]:text-lg"
            >
              Add a book to your shelf
            </h2>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            className="lbl box-btn shrink-0"
            aria-label="Close add book dialog"
          >
            <X size={13} weight="bold" />
            Close
          </button>
        </div>

        {/* Mode selector tabs */}
        {!draft && !activeAttachJob && !localUpload && (
          <div className="flex shrink-0 overflow-x-auto border-b border-[var(--hairline)] px-3 pt-2.5 [scrollbar-width:none] sm:px-6 sm:pt-3 [&::-webkit-scrollbar]:hidden">
            {(
              [
                { id: "search", shortLabel: "Search", label: "AI & Title Search" },
                ...(opdsUrl?.trim()
                  ? [
                      {
                        id: "personal" as const,
                        shortLabel: "Personal",
                        label: "Personal Library"
                      }
                    ]
                  : []),
                {
                  id: "upload",
                  shortLabel: "Upload File",
                  label: "Upload File / Kindle / Cover"
                },
                { id: "manual", shortLabel: "Manual", label: "Manual Entry" }
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setError(null);
                  setPendingLocalEbook(null);
                  if (t.id === "manual") {
                    setDraft({
                      title: "",
                      subtitle: "",
                      authors: "",
                      synopsis: "",
                      publishedYear: "",
                      pageCount: "",
                      isbn: "",
                      categories: "",
                      genre: "Literary Fiction",
                      collectionIds: [],
                      coverUrl: "",
                      spineColor: ARCHIVAL_SPINE_SWATCHES[1].hex,
                      status: "want_to_read",
                      format: "physical",
                      source: "manual"
                    });
                  }
                }}
                className={`lbl -mb-px shrink-0 border-b-2 px-3 py-2.5 transition-colors ${
                  tab === t.id
                    ? "border-[var(--cobalt)] text-[var(--cobalt)]"
                    : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]"
                }`}
              >
                <span className="sm:hidden">{t.shortLabel}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-4 sm:p-6 [@media(max-height:500px)]:p-3">
          {error && (
            <div
              role="alert"
              className="mb-4 border border-[var(--danger)] bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)] [overflow-wrap:anywhere]"
            >
              {error}
            </div>
          )}

          {/* Async Remote Ebook Attach Progress View */}
          {activeAttachJob ? (() => {
            const job = activeAttachJob.job;
            const isCancelled = job.status === "cancelled";
            const metricsLine = formatDownloadMetricsLine({
              receivedBytes: job.receivedBytes,
              totalBytes: job.totalBytes,
              percent: job.percent,
              speedBytesPerSec: job.speedBytesPerSec
            });

            return (
              <div className="space-y-5 py-6 text-center [@media(max-height:500px)]:space-y-2.5 [@media(max-height:500px)]:py-1">
                <span className="lbl text-[var(--cobalt)]">
                  {isCancelled
                    ? "BOOK SAVED · DOWNLOAD CANCELLED"
                    : "BOOK SAVED · ATTACHING EBOOK"}
                </span>
                <div className="space-y-1 [@media(max-height:500px)]:space-y-0.5">
                  <h3 className="serif text-2xl font-normal text-[var(--ink)] [overflow-wrap:anywhere] [@media(max-height:500px)]:text-lg">
                    {activeAttachJob.book.title}
                  </h3>
                  {activeAttachJob.sourceLabel && (
                    <p className="text-xs text-[var(--muted)] [overflow-wrap:anywhere] [@media(max-height:500px)]:hidden">
                      {activeAttachJob.sourceLabel}
                    </p>
                  )}
                </div>

                <div className="mx-auto max-w-md space-y-2.5 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4 text-left [@media(max-height:500px)]:space-y-1.5 [@media(max-height:500px)]:p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      data-testid="attach-job-stage"
                      className={`lbl rounded-full border border-[var(--hairline)] bg-[var(--sheet)] px-2.5 py-0.5 text-[10px] ${
                        isCancelled
                          ? "text-[var(--muted)]"
                          : "text-[var(--cobalt)]"
                      }`}
                    >
                      {formatStageLabel(job.status)}
                    </span>
                    {metricsLine && !isCancelled && (
                      <span
                        data-testid="attach-job-metrics"
                        className="mono text-[11px] text-[var(--muted)]"
                      >
                        {metricsLine}
                      </span>
                    )}
                  </div>

                  {!isCancelled && (
                    <DownloadProgressBar
                      ariaLabel={`Ebook download progress for ${activeAttachJob.book.title}`}
                      totalBytes={job.totalBytes}
                      percent={job.percent}
                    />
                  )}

                  <p
                    data-testid="attach-job-status"
                    className="text-xs text-[var(--muted)] [overflow-wrap:anywhere]"
                  >
                    {formatAttachJobStatus(job, clockNow)}
                  </p>
                </div>

                <div className="mx-auto max-w-xs border-t border-[var(--hairline)] pt-4 [@media(max-height:500px)]:hidden">
                  <p className="text-xs text-[var(--muted)]">
                    {isCancelled
                      ? "Book saved to shelf without an ebook file. You can attach one later from the Read tab."
                      : "The book is already on your shelf. You can wait here or keep browsing while the server finishes attaching the file."}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2 [@media(max-height:500px)]:pt-0.5">
                  {isCancelled ? (
                    <button
                      type="button"
                      onClick={closeCleanly}
                      className="lbl box-btn box-btn-solid h-10 px-5 [@media(max-height:500px)]:h-9"
                    >
                      Close
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleCancelAttachJob}
                        disabled={cancellingAttach}
                        className="lbl box-btn h-10 px-5 border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-50 [@media(max-height:500px)]:h-9"
                      >
                        {cancellingAttach ? "Cancelling..." : "Cancel"}
                      </button>
                      <button
                        type="button"
                        onClick={resetAndClose}
                        disabled={cancellingAttach}
                        className="lbl box-btn box-btn-solid h-10 px-5 disabled:opacity-50 [@media(max-height:500px)]:h-9"
                      >
                        Finish in background
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })() : localUpload ? (
            <div className="space-y-5 py-6 text-center">
              <span className="lbl text-[var(--cobalt)]">
                BOOK SAVED · UPLOADING EBOOK
              </span>
              <div className="space-y-1">
                <h3 className="serif text-2xl font-normal text-[var(--ink)] [overflow-wrap:anywhere]">
                  {localUpload.book.title}
                </h3>
                <p
                  title={localUpload.fileName}
                  className="mx-auto max-w-full truncate text-xs text-[var(--muted)]"
                >
                  {localUpload.fileName}
                </p>
              </div>

              <UploadProgressCard
                progress={localUpload.progress}
                ariaLabel={`Ebook upload progress for ${localUpload.book.title}`}
                statusMessage={
                  localUpload.progress.percent === 100
                    ? "Validating and saving ebook..."
                    : "Uploading file to your private library..."
                }
                onCancel={() => localUploadAbortRef.current?.abort()}
                testId="add-book-local-upload-progress"
              />
            </div>
          ) : draft ? (
            <form onSubmit={handleCommitBook} className="space-y-5">
              <div className="flex items-center justify-between border-b border-[var(--hairline)] pb-3">
                <span className="lbl text-[var(--cobalt)]">
                  CONFIRM METADATA & SPINE
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(null);
                    setPendingLocalEbook(null);
                    if (tab === "manual") setTab("search");
                  }}
                  className="lbl text-[var(--muted)] hover:text-[var(--ink)]"
                >
                  BACK TO RESULTS
                </button>
              </div>

              <div className="grid gap-6 sm:grid-cols-[160px_minmax(0,1fr)]">
                {/* Cover Preview + Manual Override */}
                <div className="flex min-w-0 flex-col gap-3">
                  <div
                    className="relative aspect-[2/3] w-full overflow-hidden border border-[var(--hairline)]"
                    style={{ backgroundColor: draft.spineColor }}
                  >
                    {draft.coverUrl ? (
                      <img
                        src={draft.coverUrl}
                        alt="Book cover preview"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full min-w-0 flex-col justify-between p-4 text-[#F4F2ED]">
                        <span className="lbl text-[8px] opacity-75">
                          CLOTH EDITION
                        </span>
                        <span className="serif line-clamp-4 text-lg leading-tight [overflow-wrap:anywhere]">
                          {draft.title || "Untitled"}
                        </span>
                        <span className="lbl max-w-full truncate text-[8px] opacity-75">
                          {draft.authors || "Author"}
                        </span>
                      </div>
                    )}
                  </div>

                  <input
                    ref={manualCoverRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) handleManualCoverPick(f);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => manualCoverRef.current?.click()}
                    className="lbl box-btn w-full"
                  >
                    <Camera size={12} />
                    REPLACE COVER
                  </button>

                  <div>
                    <span className="lbl block text-[var(--muted)]">
                      3D SPINE COLOR
                    </span>
                    <div className="mt-2 grid grid-cols-6 gap-1.5">
                      {ARCHIVAL_SPINE_SWATCHES.map((swatch) => (
                        <button
                          key={swatch.hex}
                          type="button"
                          title={swatch.name}
                          aria-label={swatch.name}
                          onClick={() =>
                            setDraft({ ...draft, spineColor: swatch.hex })
                          }
                          className={`h-5 w-full border ${
                            draft.spineColor === swatch.hex
                              ? "border-[var(--ink)] ring-1 ring-[var(--ink)]"
                              : "border-transparent"
                          }`}
                          style={{ backgroundColor: swatch.hex }}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                {/* Metadata Form */}
                <div className="grid min-w-0 gap-3.5">
                  <div>
                    <label className="lbl block text-[var(--muted)]">
                      TITLE *
                    </label>
                    <input
                      required
                      value={draft.title}
                      onChange={(e) =>
                        setDraft({ ...draft, title: e.target.value })
                      }
                      className="serif mt-1 h-10 w-full border border-[var(--hairline)] bg-[var(--surface)] px-3 text-lg"
                    />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        AUTHOR(S)
                      </label>
                      <input
                        value={draft.authors}
                        onChange={(e) =>
                          setDraft({ ...draft, authors: e.target.value })
                        }
                        placeholder="Comma separated"
                        className="mt-1 h-9 w-full border border-[var(--hairline)] bg-[var(--surface)] px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        COVER URL (AUTO-CACHED)
                      </label>
                      <input
                        value={draft.coverUrl}
                        onChange={(e) =>
                          setDraft({ ...draft, coverUrl: e.target.value })
                        }
                        placeholder="https://..."
                        className="mono mt-1 h-9 w-full border border-[var(--hairline)] bg-[var(--surface)] px-3 text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        YEAR
                      </label>
                      <input
                        type="number"
                        value={draft.publishedYear}
                        onChange={(e) =>
                          setDraft({ ...draft, publishedYear: e.target.value })
                        }
                        className="mono mt-1 h-9 w-full border border-[var(--hairline)] bg-[var(--surface)] px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        PAGES
                      </label>
                      <input
                        type="number"
                        value={draft.pageCount}
                        onChange={(e) =>
                          setDraft({ ...draft, pageCount: e.target.value })
                        }
                        className="mono mt-1 h-9 w-full border border-[var(--hairline)] bg-[var(--surface)] px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        ISBN
                      </label>
                      <input
                        value={draft.isbn}
                        onChange={(e) =>
                          setDraft({ ...draft, isbn: e.target.value })
                        }
                        className="mono mt-1 h-9 w-full border border-[var(--hairline)] bg-[var(--surface)] px-3 text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        SHELF STATUS
                      </label>
                      <select
                        value={draft.status}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            status: e.target.value as BookStatus
                          })
                        }
                        className="mt-1 h-11 w-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-sm sm:h-9"
                      >
                        <option value="reading">Reading</option>
                        <option value="want_to_read">Want to Read</option>
                        <option value="finished">Finished</option>
                        <option value="paused">Paused</option>
                      </select>
                    </div>
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        READING FORMAT
                      </label>
                      <select
                        value={draft.format}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            format: e.target.value as BookFormat
                          })
                        }
                        className="mt-1 h-11 w-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-sm sm:h-9"
                      >
                        <option value="physical">Physical Book</option>
                        <option value="kindle">Kindle</option>
                        <option value="both">Physical + Kindle</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="lbl block text-[var(--muted)]">
                        SUBTITLE
                      </label>
                      <input
                        value={draft.subtitle}
                        onChange={(e) =>
                          setDraft({ ...draft, subtitle: e.target.value })
                        }
                        placeholder="Optional subtitle"
                        className="mt-1 h-9 w-full border border-[var(--hairline)] bg-[var(--surface)] px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="add-book-genre-select"
                        className="lbl block text-[var(--muted)]"
                      >
                        GENRE
                      </label>
                      <select
                        id="add-book-genre-select"
                        data-testid="add-book-genre-select"
                        value={draft.genre}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            genre: e.target.value as BookGenre
                          })
                        }
                        className="mt-1 h-11 w-full border border-[var(--hairline)] bg-[var(--surface)] px-2.5 text-sm sm:h-9"
                      >
                        {BOOK_GENRES.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="border-t border-[var(--hairline)] pt-3">
                    <CollectionChecklist
                      collections={collections}
                      selectedIds={draft.collectionIds}
                      onToggle={(cid) =>
                        setDraft((prev) => {
                          if (!prev) return prev;
                          const exists = prev.collectionIds.includes(cid);
                          return {
                            ...prev,
                            collectionIds: exists
                              ? prev.collectionIds.filter((id) => id !== cid)
                              : [...prev.collectionIds, cid]
                          };
                        })
                      }
                      onCreateCollection={onCreateCollection}
                      compact
                    />
                  </div>

                  <div>
                    <label className="lbl block text-[var(--muted)]">
                      Synopsis (auto-filled by AI / catalog)
                    </label>
                    <textarea
                      rows={4}
                      value={draft.synopsis}
                      onChange={(e) =>
                        setDraft({ ...draft, synopsis: e.target.value })
                      }
                      className="serif stationery-input mt-1 w-full p-3 text-sm leading-relaxed"
                    />
                  </div>

                  {/* Built-in Reader Attachment Banner */}
                  {pendingLocalEbook && (
                    <div className="space-y-2">
                      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--hairline)] bg-[var(--sage-soft)] px-4 py-3 text-xs text-[var(--sage)]">
                        <span className="flex min-w-0 flex-1 items-center gap-2 font-medium [overflow-wrap:anywhere]">
                          <BookOpenText size={16} className="shrink-0" />
                          <span className="min-w-0">
                            Attach {pendingLocalEbook.name} to Endpaper&apos;s built-in
                            reader
                          </span>
                        </span>
                        <input
                          type="checkbox"
                          checked={Boolean(draft.attachLocalEbook)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              attachLocalEbook: e.target.checked
                            })
                          }
                          className="shrink-0 accent-[var(--sage)]"
                        />
                      </label>
                      {pdfConversionEnabled &&
                        draft.attachLocalEbook &&
                        pendingLocalEbook.name.toLowerCase().endsWith(".pdf") && (
                          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--ink)]">
                            <span>
                              Auto-convert PDF to EPUB in background
                              {draft.genre === "Manga and Comics"
                                ? " (auto-off for Manga and Comics)"
                                : " (keeps Source PDF)"}
                            </span>
                            <input
                              type="checkbox"
                              checked={
                                draft.autoConvertPdf ??
                                draft.genre !== "Manga and Comics"
                              }
                              onChange={(e) =>
                                setDraft({
                                  ...draft,
                                  autoConvertPdf: e.target.checked
                                })
                              }
                              className="accent-[var(--sage)]"
                            />
                          </label>
                        )}
                    </div>
                  )}

                  {!pendingLocalEbook &&
                    draft.ebookMatches &&
                    draft.ebookMatches.length > 0 && (
                      <div className="rounded-xl border border-[var(--hairline)] bg-[var(--sage-soft)] p-3.5">
                        <span className="lbl flex items-center gap-1.5 text-[var(--sage)]">
                          <BookOpenText size={14} />
                          Readable file found for built-in reader
                        </span>
                        {availableLanguages.length > 0 && (
                          <div
                            className="mt-2 flex flex-wrap items-center gap-1.5"
                            role="group"
                            aria-label="Filter ebooks by language"
                          >
                            <button
                              type="button"
                              onClick={() => setLanguageFilter("all")}
                              aria-pressed={languageFilter === "all"}
                              className={`lbl rounded-full border px-2.5 py-0.5 text-[10px] transition-colors ${
                                languageFilter === "all"
                                  ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                                  : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
                              }`}
                            >
                              All
                            </button>
                            {availableLanguages.map((code) => (
                              <button
                                key={code}
                                type="button"
                                onClick={() => setLanguageFilter(code)}
                                aria-pressed={languageFilter === code}
                                className={`lbl rounded-full border px-2.5 py-0.5 text-[10px] transition-colors ${
                                  languageFilter === code
                                    ? "border-transparent bg-[var(--ink)] text-[var(--sheet)]"
                                    : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:text-[var(--ink)]"
                                }`}
                              >
                                {languageDisplayName(code) ?? code}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="mt-2 flex flex-wrap gap-2">
                          {visibleMatches.map((m) => {
                            const active =
                              draft.selectedRemoteEbook?.downloadUrl ===
                                m.downloadUrl &&
                              draft.selectedRemoteEbook?.format === m.format;
                            const provenance =
                              EBOOK_SOURCE_PROVENANCE_NOTE[m.source];
                            const provenanceTitle =
                              formatEbookProvenanceLabel(m.source);
                            return (
                              <button
                                key={`${m.downloadUrl}::${m.format}`}
                                type="button"
                                title={provenanceTitle ?? m.label}
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    selectedRemoteEbook: active ? null : m
                                  })
                                }
                                className={`lbl max-w-full rounded-full border px-3 py-1.5 text-left text-[11px] whitespace-normal transition-colors [overflow-wrap:anywhere] ${
                                  active
                                    ? "border-transparent bg-[var(--sage)] text-white"
                                    : "border-[var(--sage)]/30 bg-[var(--sheet)] text-[var(--sage)]"
                                }`}
                              >
                                {active ? "✓ " : "+ "}
                                {m.label}
                                {provenance ? ` · ${provenance.note}` : ""}
                                {pdfConversionEnabled && m.format === "pdf"
                                  ? " · PDF → EPUB"
                                  : ""}
                              </button>
                            );
                          })}
                        </div>
                        {draft.selectedRemoteEbook &&
                          formatEbookProvenanceLabel(
                            draft.selectedRemoteEbook.source
                          ) && (
                            <p className="mt-2 text-[11px] text-[var(--muted)]">
                              {formatEbookProvenanceLabel(
                                draft.selectedRemoteEbook.source
                              )}
                            </p>
                          )}
                        {pdfConversionEnabled &&
                          draft.selectedRemoteEbook?.format === "pdf" && (
                            <label className="mt-2.5 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--hairline)] bg-[var(--sheet)] px-3 py-2 text-[11px] text-[var(--ink)]">
                              <span>
                                Auto-convert PDF to EPUB in background
                                {draft.genre === "Manga and Comics"
                                  ? " (auto-off for Manga and Comics)"
                                  : " (keeps Source PDF)"}
                              </span>
                              <input
                                type="checkbox"
                                checked={
                                  draft.autoConvertPdf ??
                                  draft.genre !== "Manga and Comics"
                                }
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    autoConvertPdf: e.target.checked
                                  })
                                }
                                className="accent-[var(--sage)]"
                              />
                            </label>
                          )}
                      </div>
                    )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--hairline)] pt-4">
                <button
                  type="button"
                  onClick={resetAndClose}
                  className="lbl box-btn h-10 px-4"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="lbl box-btn box-btn-solid h-10 px-5"
                >
                  <Check size={13} weight="bold" />
                  {saving ? "CACHING COVER & SAVING..." : "ADD TO SHELF"}
                </button>
              </div>
            </form>
          ) : tab === "search" ? (
            <div className="space-y-5">
              <form
                onSubmit={handleSearch}
                className="flex flex-col gap-2 sm:flex-row"
              >
                <div className="relative flex-1">
                  <MagnifyingGlass
                    size={15}
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--muted)]"
                  />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Type a title, typo, or memory (e.g. 'novel toko buku tua tokyo' or 'pachinko')..."
                    className="h-11 w-full border border-[var(--rule)] bg-[var(--surface)] pr-3 pl-9 text-sm"
                    autoFocus
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching || !query.trim()}
                  className="lbl box-btn box-btn-cobalt h-11 px-5"
                >
                  <Sparkle size={14} weight="fill" />
                  {searching ? "FINDING..." : "FIND BOOK"}
                </button>
              </form>

              {/* Collapsible Personal OPDS Connection Helper */}
              <div
                data-testid="add-book-opds-panel"
                className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)]"
              >
                <button
                  type="button"
                  data-testid="add-book-opds-toggle"
                  aria-expanded={opdsPanelOpen}
                  onClick={() => {
                    setOpdsPanelOpen((v) => !v);
                    setOpdsNotice(null);
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                >
                  <span className="flex min-w-0 items-center gap-2 text-xs text-[var(--ink)]">
                    <PlugsConnected
                      size={14}
                      className={
                        opdsUrl
                          ? "shrink-0 text-[var(--sage)]"
                          : "shrink-0 text-[var(--muted)]"
                      }
                    />
                    <span className="truncate">
                      {opdsUrl
                        ? `Personal OPDS connected (${(() => {
                            try {
                              return new URL(opdsUrl).host;
                            } catch {
                              return opdsUrl;
                            }
                          })()})`
                        : "Connect Personal OPDS (Calibre-Web, Kavita, Komga)"}
                    </span>
                  </span>
                  <CaretDown
                    size={12}
                    weight="bold"
                    className={`shrink-0 text-[var(--muted)] transition-transform ${
                      opdsPanelOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {opdsPanelOpen && (
                  <div
                    data-testid="add-book-opds-form"
                    className="space-y-2.5 border-t border-[var(--hairline)] px-3.5 py-3"
                  >
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="url"
                        aria-label="Personal OPDS feed URL"
                        value={opdsDraft}
                        onChange={(e) => setOpdsDraft(e.target.value)}
                        placeholder="https://books.example.com/opds"
                        className="mono h-9 min-w-0 flex-1 rounded-lg border border-[var(--rule)] bg-[var(--sheet)] px-2.5 text-xs text-[var(--ink)]"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={savingOpds}
                          data-testid="add-book-opds-save"
                          onClick={async () => {
                            setSavingOpds(true);
                            setOpdsNotice(null);
                            try {
                              await onUpdateOpdsUrl(opdsDraft);
                              setOpdsNotice(
                                opdsDraft.trim()
                                  ? "Personal OPDS saved. Searches now include your library."
                                  : "Personal OPDS disconnected."
                              );
                            } catch (err) {
                              setOpdsNotice(
                                err instanceof Error
                                  ? err.message
                                  : "Could not save OPDS URL."
                              );
                            } finally {
                              setSavingOpds(false);
                            }
                          }}
                          className="lbl box-btn box-btn-solid h-9 px-3.5"
                        >
                          {savingOpds ? "Saving..." : "Save"}
                        </button>
                        {opdsUrl && (
                          <button
                            type="button"
                            disabled={savingOpds}
                            onClick={async () => {
                              setSavingOpds(true);
                              setOpdsNotice(null);
                              try {
                                setOpdsDraft("");
                                await onUpdateOpdsUrl("");
                                setOpdsNotice("Personal OPDS disconnected.");
                              } finally {
                                setSavingOpds(false);
                              }
                            }}
                            className="lbl box-btn h-9 px-3"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-[11px] text-[var(--muted)]">
                      Calibre-Web: <span className="mono">/opds</span> ·
                      Kavita: <span className="mono">/api/opds/&#123;key&#125;</span>{" "}
                      · Komga: <span className="mono">/opds/v1.2/catalog</span>
                    </p>
                    {opdsNotice && (
                      <p className="text-xs text-[var(--cobalt)]">
                        {opdsNotice}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {searchNote && (
                <p className="text-xs text-[var(--muted)]">{searchNote}</p>
              )}

              {candidates.length === 0 && !searching ? (
                <div className="border border-dashed border-[var(--hairline)] px-6 py-10 text-center">
                  <p className="serif text-lg text-[var(--ink)]">
                    Describe a book or type any partial title.
                  </p>
                  <p className="mt-1.5 text-xs text-[var(--muted)]">
                    Searches Google Books, Open Library, Project Gutenberg,
                    Standard Ebooks, Internet Archive, Wikisource, DOAB /
                    OAPEN, OpenStax, Open Textbook Library, and your Personal
                    OPDS server in parallel.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[var(--hairline)] border border-[var(--hairline)] bg-[var(--surface)]">
                  {candidates.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="flex min-w-0 flex-1 gap-4">
                        <div className="h-24 w-16 shrink-0 overflow-hidden border border-[var(--hairline)] bg-[var(--paper)]">
                          {item.coverUrl ? (
                            <img
                              src={item.coverUrl}
                              alt={`Cover of ${item.title}`}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center p-1 text-center text-[9px] text-[var(--muted)]">
                              NO COVER
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="serif text-lg leading-snug font-normal [overflow-wrap:anywhere]">
                            {item.title}
                          </h3>
                          <p className="lbl mt-0.5 whitespace-normal text-[var(--cobalt)] [overflow-wrap:anywhere]">
                            {item.authors.join(", ")}
                            {item.publishedYear ? ` / ${item.publishedYear}` : ""}
                            {item.pageCount ? ` / ${item.pageCount}P` : ""}
                          </p>
                          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
                            {item.synopsis}
                          </p>
                          {item.confidenceNote && (
                            <p className="mt-1.5 text-[11px] italic text-[var(--cobalt)] [overflow-wrap:anywhere]">
                              {item.confidenceNote}
                            </p>
                          )}
                          {item.ebookMatches && item.ebookMatches.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {item.ebookMatches.map((m) => {
                                const provenance =
                                  EBOOK_SOURCE_PROVENANCE_NOTE[m.source];
                                const provenanceTitle =
                                  formatEbookProvenanceLabel(m.source);
                                return (
                                  <span
                                    key={`${m.downloadUrl}::${m.format}`}
                                    title={provenanceTitle ?? m.label}
                                    className="lbl inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--sage-soft)] px-2.5 py-1 text-[10px] text-[var(--sage)]"
                                  >
                                    <BookOpenText size={11} className="shrink-0" />
                                    <span className="truncate">
                                      {m.label}
                                      {provenance
                                        ? ` · ${provenance.note}`
                                        : ""}
                                    </span>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => selectCandidateForReview(item, "ai_search")}
                        className="lbl box-btn box-btn-cobalt shrink-0 self-start sm:self-center"
                      >
                        SELECT
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : tab === "personal" ? (
            /* Personal Calibre-Web / OPDS Catalog Browser */
            <div className="space-y-4" data-testid="add-book-personal-tab">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <MagnifyingGlass
                    size={15}
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--muted)]"
                  />
                  <input
                    value={personalFilter}
                    onChange={(e) => setPersonalFilter(e.target.value)}
                    placeholder="Filter your Calibre-Web library by title, author, or language..."
                    className="stationery-input h-10 w-full pr-3 pl-9 text-sm"
                  />
                </div>
                <button
                  type="button"
                  disabled={personalLoading}
                  onClick={() => setPersonalReloadNonce((n) => n + 1)}
                  className="lbl box-btn h-10 shrink-0 px-4"
                >
                  {personalLoading ? "Loading..." : `Refresh (${personalItems.length})`}
                </button>
              </div>

              {personalLoading && personalItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--hairline)] px-6 py-10 text-center">
                  <p className="serif text-base text-[var(--muted)]">
                    Loading your Personal OPDS library...
                  </p>
                </div>
              ) : filteredPersonalItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--hairline)] px-6 py-10 text-center">
                  <p className="serif text-base text-[var(--ink)]">
                    {personalItems.length === 0
                      ? "No books found in your Personal OPDS feed yet."
                      : "No books matched your filter."}
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[var(--hairline)] rounded-xl border border-[var(--hairline)] bg-[var(--surface)]">
                  {filteredPersonalItems.map((item) => {
                    const langName = languageDisplayName(item.language);
                    return (
                      <li
                        key={item.downloadUrl}
                        className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1">
                          <h3 className="serif text-lg leading-snug font-normal text-[var(--ink)] [overflow-wrap:anywhere]">
                            {item.title || "Untitled"}
                          </h3>
                          <p className="lbl mt-0.5 whitespace-normal text-[var(--cobalt)] [overflow-wrap:anywhere]">
                            {(item.authors && item.authors.length > 0
                              ? item.authors
                              : ["Unknown Author"]
                            ).join(", ")}
                            {item.publishedYear ? ` / ${item.publishedYear}` : ""}
                            {langName ? ` / ${langName.toUpperCase()}` : ""}
                          </p>
                          {item.synopsis && (
                            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
                              {item.synopsis}
                            </p>
                          )}
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <span
                              title={item.label}
                              className="lbl inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--sage-soft)] px-2.5 py-0.5 text-[10px] text-[var(--sage)]"
                            >
                              <BookOpenText size={11} className="shrink-0" />
                              <span className="truncate">
                                {item.label}
                                {langName ? ` · ${langName}` : ""}
                              </span>
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            selectCandidateForReview(
                              {
                                id: `opds-${item.downloadUrl}`,
                                title: item.title || "Untitled",
                                authors:
                                  item.authors && item.authors.length > 0
                                    ? item.authors
                                    : ["Unknown Author"],
                                synopsis:
                                  item.synopsis ||
                                  "Imported from your personal Calibre-Web library.",
                                publishedYear: item.publishedYear,
                                categories: [],
                                source: "personal_opds",
                                ebookMatches: [item]
                              },
                              item.format === "pdf" ? "pdf" : "epub"
                            )
                          }
                          className="lbl box-btn box-btn-cobalt shrink-0 self-start sm:self-center"
                        >
                          SELECT &amp; ATTACH
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          ) : (
            /* Upload tab: EPUB, PDF, Kindle Clippings, Cover Photo */
            <div className="space-y-5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".epub,.pdf,.txt,.csv,image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) handleFileUpload(f);
                }}
              />

              {uploading && parseUpload ? (
                <div className="py-2">
                  <UploadProgressCard
                    fileName={parseUpload.fileName}
                    progress={parseUpload.progress}
                    ariaLabel={`Upload progress for ${parseUpload.fileName}`}
                    statusMessage={
                      parseUpload.progress.percent === 100
                        ? "Reading metadata & matching catalog..."
                        : "Uploading file for metadata detection..."
                    }
                    onCancel={() => parseAbortRef.current?.abort()}
                    testId="add-book-parse-upload-progress"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full flex-col items-center justify-center gap-3 border border-dashed border-[var(--rule)] bg-[var(--surface)] px-6 py-10 text-center transition-colors hover:border-[var(--cobalt)]"
                >
                  <UploadSimple size={24} className="text-[var(--cobalt)]" />
                  <div>
                    <p className="serif text-xl text-[var(--ink)]">
                      Choose EPUB, PDF, Kindle Clippings, Goodreads / StoryGraph CSV, or cover photo
                    </p>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      EPUB and PDF files are parsed AND saved privately for
                      Endpaper&apos;s built-in reader; Goodreads and StoryGraph
                      CSVs import books and reviews while skipping duplicates.
                    </p>
                  </div>
                  <span className="lbl box-btn mt-1">BROWSE FILES</span>
                </button>
              )}

              {searchNote && (
                <p className="text-xs text-[var(--muted)]">{searchNote}</p>
              )}

              {/* Goodreads / StoryGraph CSV Selection List */}
              {csvBooks.length > 0 && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="lbl text-[var(--cobalt)]">
                      {csvPlatform === "storygraph"
                        ? "STORYGRAPH EXPORT READY"
                        : "GOODREADS EXPORT READY"}
                    </span>
                    <button
                      type="button"
                      disabled={saving || selectedCsvKeys.size === 0}
                      onClick={() => void handleImportSelectedCsv()}
                      className="lbl box-btn box-btn-solid h-9 px-4"
                    >
                      {saving
                        ? "IMPORTING..."
                        : `IMPORT ${selectedCsvKeys.size} BOOKS`}
                    </button>
                  </div>

                  <ul className="max-h-72 divide-y divide-[var(--hairline)] overflow-y-auto border border-[var(--hairline)] bg-[var(--surface)]">
                    {csvBooks.map((cb, idx) => {
                      const checked = selectedCsvKeys.has(idx);
                      return (
                        <li key={`${cb.title}-${idx}`} className="p-3.5">
                          <label className="flex cursor-pointer items-start gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next = new Set(selectedCsvKeys);
                                if (checked) next.delete(idx);
                                else next.add(idx);
                                setSelectedCsvKeys(next);
                              }}
                              className="mt-1 accent-[var(--cobalt)]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  title={cb.title}
                                  className="serif min-w-0 truncate text-base"
                                >
                                  {cb.title}
                                </span>
                                <span className="lbl shrink-0 text-[9.5px] text-[var(--cobalt)]">
                                  {cb.status.replace(/_/g, " ")}
                                  {cb.rating ? ` · ${cb.rating}/5` : ""}
                                </span>
                              </div>
                              <p className="lbl mt-0.5 whitespace-normal text-[var(--muted)] [overflow-wrap:anywhere]">
                                {cb.authors.join(", ")}
                                {cb.pageCount ? ` / ${cb.pageCount}P` : ""}
                                {cb.review ? " / HAS REVIEW" : ""}
                                {cb.shelfNames && cb.shelfNames.length > 0
                                  ? ` / Collections: ${cb.shelfNames.join(", ")}`
                                  : ""}
                              </p>
                            </div>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Kindle Clippings Selection List */}
              {kindleBooks.length > 0 && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="lbl text-[var(--cobalt)]">
                      KINDLE HIGHLIGHTS READY TO IMPORT
                    </span>
                    <button
                      type="button"
                      disabled={saving || selectedKindleKeys.size === 0}
                      onClick={handleImportSelectedKindle}
                      className="lbl box-btn box-btn-solid h-9 px-4"
                    >
                      {saving
                        ? "IMPORTING..."
                        : `IMPORT ${selectedKindleKeys.size} BOOKS`}
                    </button>
                  </div>

                  <ul className="divide-y divide-[var(--hairline)] border border-[var(--hairline)] bg-[var(--surface)]">
                    {kindleBooks.map((kb, idx) => {
                      const checked = selectedKindleKeys.has(idx);
                      return (
                        <li key={`${kb.title}-${idx}`} className="p-4">
                          <label className="flex cursor-pointer items-start gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next = new Set(selectedKindleKeys);
                                if (checked) next.delete(idx);
                                else next.add(idx);
                                setSelectedKindleKeys(next);
                              }}
                              className="mt-1 accent-[var(--cobalt)]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <span className="serif min-w-0 flex-1 text-base [overflow-wrap:anywhere]">
                                  {kb.title}
                                </span>
                                <span className="mono shrink-0 text-xs text-[var(--cobalt)]">
                                  {kb.highlights.length} highlights
                                </span>
                              </div>
                              <p className="lbl mt-0.5 whitespace-normal text-[var(--muted)] [overflow-wrap:anywhere]">
                                {kb.author}
                              </p>
                              <p className="serif mt-2 line-clamp-2 italic text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
                                &ldquo;{kb.highlights[0]?.text}&rdquo;
                              </p>
                            </div>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              <div className="grid gap-3 pt-2 sm:grid-cols-3">
                <div className="border border-[var(--hairline)] bg-[var(--surface)] p-3.5">
                  <FileText size={16} className="text-[var(--cobalt)]" />
                  <p className="lbl mt-2">EPUB & PDF</p>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    Pulls embedded cover, page count, ISBN, and synopsis.
                  </p>
                </div>
                <div className="border border-[var(--hairline)] bg-[var(--surface)] p-3.5">
                  <FileText size={16} className="text-[var(--cobalt)]" />
                  <p className="lbl mt-2">KINDLE CLIPPINGS</p>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    Imports books and sends every highlight into quote cards.
                  </p>
                </div>
                <div className="border border-[var(--hairline)] bg-[var(--surface)] p-3.5">
                  <Camera size={16} className="text-[var(--cobalt)]" />
                  <p className="lbl mt-2">COVER PHOTO</p>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    9router vision identifies the edition from a phone photo.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
