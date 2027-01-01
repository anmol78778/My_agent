import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Database,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCcw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import {
  askKnowledgeBase,
  browseDriveForKnowledge,
  deleteKnowledgeDocument,
  getKnowledgeDocuments,
  getKnowledgeStatus,
  indexDriveSelection,
  syncKnowledgeDocuments,
} from "@/features/knowledge";

const darkPanel =
  "border border-white/10 bg-white/[0.04] shadow-[0_20px_60px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl";

const whiteBtn =
  "rounded-xl border-0 bg-white text-zinc-900 hover:bg-zinc-200 hover:text-zinc-900";

const ghostBtn =
  "rounded-xl border border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10 hover:text-white";

const STATUS_BADGES = {
  completed: {
    label: "Indexed",
    cls: "border-emerald-400/25 bg-emerald-500/10 text-emerald-300",
    icon: CheckCircle2,
  },
  processing: {
    label: "Processing",
    cls: "border-sky-400/25 bg-sky-500/10 text-sky-300",
    icon: Loader2,
  },
  pending: {
    label: "Queued",
    cls: "border-amber-400/25 bg-amber-500/10 text-amber-300",
    icon: Loader2,
  },
  failed: {
    label: "Failed",
    cls: "border-red-400/25 bg-red-500/10 text-red-300",
    icon: XCircle,
  },
};

const SUGGESTED_QUESTIONS = [
  "Summarize my latest project report.",
  "What technologies are mentioned in my documentation?",
  "Compare the key points across my indexed documents.",
  "What were the key decisions in my meeting notes?",
];

const formatDate = (value) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(d);
};

const formatBytes = (bytes) => {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

function SourcesAccordion({ sources = [] }) {
  const [open, setOpen] = useState(false);
  if (!Array.isArray(sources) || sources.length === 0) return null;

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-black/25">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-zinc-300 transition hover:text-white"
      >
        <span className="flex items-center gap-1.5">
          <BookOpen size={13} className="text-sky-300" />
          {sources.length} {sources.length === 1 ? "Source" : "Sources"} referenced
        </span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>

      {open && (
        <div className="space-y-2 border-t border-white/10 p-2.5">
          {sources.map((src, idx) => (
            <div
              key={`${src.documentId}-${src.pageNumber ?? "np"}-${idx}`}
              className="rounded-lg border border-white/8 bg-white/[0.03] p-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 font-medium text-zinc-100">
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-sky-500/20 px-1 text-[10px] text-sky-200">
                    {idx + 1}
                  </span>
                  <span className="truncate">{src.documentName}</span>
                  {typeof src.pageNumber === "number" && src.pageNumber > 0 && (
                    <span className="shrink-0 rounded border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-300">
                      Page {src.pageNumber}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {typeof src.score === "number" && (
                    <span className="text-[10px] text-zinc-500">
                      {(src.score * 100).toFixed(0)}% match
                    </span>
                  )}
                  {src.sourceUrl && (
                    <a
                      href={src.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:text-sky-200 hover:underline"
                    >
                      Open <ExternalLink size={11} />
                    </a>
                  )}
                </div>
              </div>
              {src.excerpt && (
                <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-zinc-400">
                  {src.excerpt}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DrivePickerModal({ open, onClose, onIndexed }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [breadcrumbs, setBreadcrumbs] = useState([{ id: null, name: "My Drive" }]);
  const [selectedFiles, setSelectedFiles] = useState(new Set());
  const [selectedFolders, setSelectedFolders] = useState(new Set());
  const [submitting, setSubmitting] = useState(false);

  const currentFolderId = breadcrumbs[breadcrumbs.length - 1]?.id ?? null;

  const loadFolder = useCallback(async (folderId, q = "") => {
    setLoading(true);
    setError("");
    try {
      const data = await browseDriveForKnowledge({ folderId, q, pageSize: 40 });
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          "Could not load Google Drive files."
      );
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const run = async () => {
      try {
        const data = await browseDriveForKnowledge({
          folderId: currentFolderId,
          q: "",
          pageSize: 40,
        });
        if (active) {
          setItems(Array.isArray(data?.items) ? data.items : []);
          setError("");
        }
      } catch (err) {
        if (active) {
          setError(
            err?.response?.data?.message ||
              err?.message ||
              "Could not load Google Drive files."
          );
          setItems([]);
        }
      }
    };
    run();
    return () => {
      active = false;
    };
  }, [open, currentFolderId]);

  if (!open) return null;

  const toggleItem = (item) => {
    if (!item.supported) return;
    if (item.isFolder) {
      setSelectedFolders((prev) => {
        const next = new Set(prev);
        if (next.has(item.id)) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
    } else {
      setSelectedFiles((prev) => {
        const next = new Set(prev);
        if (next.has(item.id)) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
    }
  };

  const enterFolder = (folder) => {
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
    setSearchInput("");
  };

  const jumpBreadcrumb = (index) => {
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
    setSearchInput("");
  };

  const handleSearch = (e) => {
    e.preventDefault();
    loadFolder(currentFolderId, searchInput);
  };

  const handleIndex = async () => {
    if (selectedFiles.size === 0 && selectedFolders.size === 0) return;
    setSubmitting(true);
    setError("");
    try {
      const result = await indexDriveSelection({
        fileIds: [...selectedFiles],
        folderIds: [...selectedFolders],
      });
      setSelectedFiles(new Set());
      setSelectedFolders(new Set());
      onIndexed(result);
      onClose();
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          "Failed to queue documents for indexing."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const totalSelected = selectedFiles.size + selectedFolders.size;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#191b22] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              Select Google Drive Files or Folders
            </h2>
            <p className="text-xs text-zinc-400">
              Supports PDF, DOCX, TXT, MD, CSV, JSON, and Google Docs/Sheets/Slides.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            aria-label="Close picker"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-3 border-b border-white/10 px-5 py-3">
          <div className="flex flex-wrap items-center gap-1 text-xs text-zinc-400">
            {breadcrumbs.map((crumb, idx) => (
              <span key={`${crumb.id ?? "root"}-${idx}`} className="flex items-center gap-1">
                {idx > 0 && <ChevronRight size={12} className="text-zinc-600" />}
                <button
                  type="button"
                  onClick={() => jumpBreadcrumb(idx)}
                  className={`rounded px-1.5 py-0.5 transition hover:bg-white/10 ${
                    idx === breadcrumbs.length - 1
                      ? "font-medium text-white"
                      : "text-zinc-400"
                  }`}
                >
                  {crumb.name}
                </button>
              </span>
            ))}
          </div>

          <form onSubmit={handleSearch} className="flex gap-2">
            <div className="relative flex-1">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
              />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search file or folder name..."
                className="border-white/10 bg-white/[0.04] pl-8 text-sm text-white placeholder:text-zinc-500"
              />
            </div>
            <Button type="submit" size="sm" className={ghostBtn}>
              Search
            </Button>
          </form>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3">
          {error && (
            <div className="mb-3 rounded-xl border border-red-400/25 bg-red-500/10 p-3 text-xs text-red-200">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-zinc-400">
              <Loader2 size={16} className="animate-spin" /> Loading Drive items...
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-zinc-500">
              No files or folders found in this location.
            </div>
          ) : (
            <div className="space-y-1.5">
              {items.map((item) => {
                const isSelected = item.isFolder
                  ? selectedFolders.has(item.id)
                  : selectedFiles.has(item.id);
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 transition ${
                      isSelected
                        ? "border-sky-400/40 bg-sky-500/10"
                        : item.supported
                          ? "border-white/8 bg-white/[0.02] hover:bg-white/[0.06]"
                          : "border-white/5 bg-white/[0.01] opacity-50"
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!item.supported}
                      onClick={() => toggleItem(item)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                          isSelected
                            ? "border-sky-400 bg-sky-400 text-zinc-950"
                            : "border-white/20 bg-white/[0.04]"
                        }`}
                      >
                        {isSelected && <Check size={12} />}
                      </span>
                      {item.isFolder ? (
                        <Folder size={17} className="shrink-0 text-amber-300" />
                      ) : (
                        <FileText size={17} className="shrink-0 text-sky-300" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-zinc-100">
                          {item.name}
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          {item.fileTypeLabel}
                          {!item.isFolder && item.sizeBytes
                            ? ` · ${formatBytes(item.sizeBytes)}`
                            : ""}
                          {!item.supported ? " · Unsupported format" : ""}
                        </p>
                      </div>
                    </button>

                    {item.isFolder && (
                      <button
                        type="button"
                        onClick={() => enterFolder(item)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs text-zinc-300 transition hover:bg-white/10 hover:text-white"
                      >
                        <FolderOpen size={13} /> Open
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/10 px-5 py-3.5">
          <span className="text-xs text-zinc-400">
            {totalSelected > 0
              ? `${selectedFiles.size} file(s), ${selectedFolders.size} folder(s) selected`
              : "Select items to index"}
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" className={ghostBtn} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className={whiteBtn}
              disabled={totalSelected === 0 || submitting}
              onClick={handleIndex}
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="mr-1.5 animate-spin" /> Queuing...
                </>
              ) : (
                `Index Selected (${totalSelected})`
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function KnowledgeBase() {
  const [activeTab, setActiveTab] = useState("documents");
  const [statusData, setStatusData] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [searchQuery, setSearchQuery] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [banner, setBanner] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  // Chat state
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [selectedDocScope, setSelectedDocScope] = useState([]);
  const chatEndRef = useRef(null);

  const loadAll = useCallback(
    async (page = 1, search = appliedSearch) => {
      try {
        const [st, docsRes] = await Promise.all([
          getKnowledgeStatus(),
          getKnowledgeDocuments({ page, limit: 12, search }),
        ]);
        setStatusData(st);
        setDocuments(Array.isArray(docsRes?.documents) ? docsRes.documents : []);
        setPagination(
          docsRes?.pagination || { page: 1, totalPages: 1, total: 0 }
        );
      } catch (err) {
        setBanner({
          type: "error",
          text:
            err?.response?.data?.message ||
            err?.message ||
            "Failed to load Knowledge Base.",
        });
      } finally {
        setLoadingDocs(false);
      }
    },
    [appliedSearch]
  );

  useEffect(() => {
    loadAll(1, appliedSearch);
  }, [appliedSearch, loadAll]);

  // Auto-poll while any document is queued or processing
  const hasInFlight = useMemo(
    () =>
      documents.some((d) => d.status === "pending" || d.status === "processing"),
    [documents]
  );

  useEffect(() => {
    if (!hasInFlight) return undefined;
    const timer = window.setInterval(() => {
      loadAll(pagination.page, appliedSearch);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [hasInFlight, pagination.page, appliedSearch, loadAll]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages, chatLoading]);

  const handleSync = async () => {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await syncKnowledgeDocuments();
      setBanner({ type: "success", text: res.message || "Sync complete." });
      await loadAll(pagination.page, appliedSearch);
    } catch (err) {
      setBanner({
        type: "error",
        text: err?.response?.data?.message || err?.message || "Sync failed.",
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleReindexOne = async (doc) => {
    setBanner(null);
    try {
      await indexDriveSelection({ fileIds: [doc.driveFileId], forceReindex: true });
      setBanner({
        type: "success",
        text: `Queued "${doc.name}" for re-indexing.`,
      });
      await loadAll(pagination.page, appliedSearch);
    } catch (err) {
      setBanner({
        type: "error",
        text: err?.response?.data?.message || err?.message || "Re-index failed.",
      });
    }
  };

  const handleDelete = async (doc) => {
    setDeletingId(doc.id);
    setBanner(null);
    try {
      await deleteKnowledgeDocument(doc.id);
      setSelectedDocScope((prev) => prev.filter((id) => id !== doc.id));
      setBanner({
        type: "success",
        text: `Removed "${doc.name}" and its vectors.`,
      });
      await loadAll(pagination.page, appliedSearch);
    } catch (err) {
      setBanner({
        type: "error",
        text: err?.response?.data?.message || err?.message || "Delete failed.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleAsk = async (overrideQuery = null) => {
    const q = (overrideQuery ?? chatInput).trim();
    if (!q || chatLoading) return;

    const nextHistory = chatMessages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMsg = {
      id: `u_${Date.now()}`,
      role: "user",
      content: q,
    };
    setChatMessages((prev) => [...prev, userMsg]);
    setChatInput("");
    setChatLoading(true);

    try {
      const res = await askKnowledgeBase({
        query: q,
        history: nextHistory,
        documentIds: selectedDocScope,
      });
      setChatMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          content: res.answer,
          sources: res.sources || [],
          latencyMs: res.latencyMs,
          retrievedChunks: res.retrievedChunks,
          hasSufficientContext: res.hasSufficientContext,
        },
      ]);
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: "assistant",
          isError: true,
          content:
            err?.response?.data?.message ||
            err?.message ||
            "Failed to query your Knowledge Base.",
          sources: [],
        },
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  const toggleDocScope = (id) => {
    setSelectedDocScope((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const completedDocs = useMemo(
    () => documents.filter((d) => d.status === "completed"),
    [documents]
  );

  const driveConnected = Boolean(statusData?.drive?.connected);
  const ragConfigured = Boolean(statusData?.rag?.configured);
  const missingEnvVars = statusData?.rag?.missingEnvVars || [];
  const stats = statusData?.stats || {
    total: 0,
    completed: 0,
    processing: 0,
    pending: 0,
    failed: 0,
    totalChunks: 0,
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_80%_50%_at_50%_0%,#2b2f3a_0%,#191b21_55%,#121317_100%)] text-zinc-100">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {/* Header */}
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-300 transition hover:bg-white/10 hover:text-white"
              aria-label="Back to chat"
            >
              <ArrowLeft size={18} />
            </Link>
            <div>
              <h1 className="flex items-center gap-2 text-xl font-semibold text-white">
                <Database size={20} className="text-sky-300" />
                Knowledge Base
              </h1>
              <p className="text-xs text-zinc-400">
                Chat with your Google Drive documents via semantic RAG retrieval &amp; verified citations
              </p>
            </div>
          </div>

          <div className="flex items-center rounded-xl border border-white/10 bg-white/[0.04] p-1">
            <button
              type="button"
              onClick={() => setActiveTab("documents")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                activeTab === "documents"
                  ? "bg-white text-zinc-900"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <FileText size={14} /> Documents
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("chat")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                activeTab === "chat"
                  ? "bg-white text-zinc-900"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <MessageSquare size={14} /> Chat with Drive
            </button>
          </div>
        </header>

        {/* Setup / Status Banners */}
        {statusData && !driveConnected && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            <div className="flex items-center gap-2.5">
              <AlertTriangle size={17} className="shrink-0" />
              <span>
                Google Drive is not connected yet. Connect your Google account to browse and index documents.
              </span>
            </div>
            <Link
              to="/integrations"
              className="rounded-lg bg-amber-300/20 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-300/30"
            >
              Open Integrations
            </Link>
          </div>
        )}

        {statusData && !ragConfigured && (
          <div className="mb-4 rounded-2xl border border-violet-400/25 bg-violet-500/10 px-4 py-3 text-xs text-violet-200">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle size={15} />
              RAG backend configuration needed
            </div>
            <p className="mt-1 text-violet-200/80">
              Set the following environment variable(s) in your server{" "}
              <code className="rounded bg-black/30 px-1 py-0.5">.env</code> to enable indexing and semantic search:{" "}
              <strong>{missingEnvVars.join(", ")}</strong>.
            </p>
          </div>
        )}

        {banner && (
          <div
            className={`mb-4 flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs ${
              banner.type === "error"
                ? "border-red-400/25 bg-red-500/10 text-red-200"
                : "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="ml-3 opacity-70 hover:opacity-100"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* KPI Strip */}
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className={`rounded-2xl p-4 ${darkPanel}`}>
            <p className="text-[11px] uppercase tracking-wider text-zinc-400">
              Indexed Docs
            </p>
            <p className="mt-1 text-2xl font-semibold text-white">
              {stats.completed}
            </p>
            <p className="text-[11px] text-zinc-500">{stats.total} total tracked</p>
          </div>
          <div className={`rounded-2xl p-4 ${darkPanel}`}>
            <p className="text-[11px] uppercase tracking-wider text-zinc-400">
              Vector Chunks
            </p>
            <p className="mt-1 text-2xl font-semibold text-sky-300">
              {stats.totalChunks}
            </p>
            <p className="text-[11px] text-zinc-500">
              {statusData?.rag?.vectorStore === "qdrant" ? "Qdrant" : "MongoDB"} ·{" "}
              {statusData?.rag?.embeddingModel || "gemini-embedding-001"}
            </p>
          </div>
          <div className={`rounded-2xl p-4 ${darkPanel}`}>
            <p className="text-[11px] uppercase tracking-wider text-zinc-400">
              In Progress
            </p>
            <p className="mt-1 text-2xl font-semibold text-amber-300">
              {(stats.pending || 0) + (stats.processing || 0)}
            </p>
            <p className="text-[11px] text-zinc-500">Auto-refreshes live</p>
          </div>
          <div className={`rounded-2xl p-4 ${darkPanel}`}>
            <p className="text-[11px] uppercase tracking-wider text-zinc-400">
              Drive Status
            </p>
            <p className="mt-1 text-sm font-semibold text-white truncate">
              {driveConnected
                ? statusData?.drive?.email || "Connected"
                : "Not connected"}
            </p>
            <p
              className={`text-[11px] ${
                driveConnected ? "text-emerald-400" : "text-amber-400"
              }`}
            >
              {driveConnected ? "OAuth Active" : "Action required"}
            </p>
          </div>
        </div>

        {activeTab === "documents" ? (
          <section className={`overflow-hidden rounded-2xl ${darkPanel}`}>
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setAppliedSearch(searchQuery);
                }}
                className="relative w-full sm:max-w-xs"
              >
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter indexed documents..."
                  className="border-white/10 bg-white/[0.04] pl-8 text-sm text-white placeholder:text-zinc-500"
                />
              </form>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  className={ghostBtn}
                  onClick={() => loadAll(pagination.page, appliedSearch)}
                >
                  <RefreshCcw size={14} className="mr-1.5" /> Refresh
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className={ghostBtn}
                  disabled={syncing || !driveConnected || !ragConfigured}
                  onClick={handleSync}
                >
                  {syncing ? (
                    <Loader2 size={14} className="mr-1.5 animate-spin" />
                  ) : (
                    <RotateCcw size={14} className="mr-1.5" />
                  )}
                  Sync All
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className={whiteBtn}
                  disabled={!driveConnected}
                  onClick={() => setPickerOpen(true)}
                >
                  <Plus size={14} className="mr-1.5" /> Add from Drive
                </Button>
              </div>
            </div>

            {/* Table */}
            {loadingDocs ? (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-zinc-400">
                <Loader2 size={16} className="animate-spin" /> Loading documents...
              </div>
            ) : documents.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <Database size={32} className="mx-auto mb-3 text-zinc-600" />
                <p className="text-sm font-medium text-zinc-200">
                  No documents indexed yet
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Select PDFs, DOCX files, text notes, or Google Workspace docs from your Drive to start chatting with them.
                </p>
                {driveConnected && (
                  <Button
                    type="button"
                    size="sm"
                    className={`mt-4 ${whiteBtn}`}
                    onClick={() => setPickerOpen(true)}
                  >
                    <Plus size={14} className="mr-1.5" /> Select Drive Files
                  </Button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-white/10 bg-white/[0.02] text-[11px] uppercase tracking-wider text-zinc-400">
                    <tr>
                      <th className="px-4 py-3 font-medium">Document</th>
                      <th className="px-4 py-3 font-medium">Type</th>
                      <th className="px-4 py-3 font-medium">Chunks / Pages</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Last Indexed</th>
                      <th className="px-4 py-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {documents.map((doc) => {
                      const badge = STATUS_BADGES[doc.status] || STATUS_BADGES.pending;
                      const BadgeIcon = badge.icon;
                      const isSpinning =
                        doc.status === "pending" || doc.status === "processing";
                      return (
                        <tr key={doc.id} className="hover:bg-white/[0.03]">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <FileText size={15} className="shrink-0 text-sky-300" />
                              <div className="min-w-0">
                                {doc.sourceUrl ? (
                                  <a
                                    href={doc.sourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-medium text-zinc-100 hover:text-sky-300 hover:underline"
                                  >
                                    <span className="truncate max-w-[240px]">
                                      {doc.name}
                                    </span>
                                    <ExternalLink size={11} className="shrink-0 opacity-60" />
                                  </a>
                                ) : (
                                  <span className="font-medium text-zinc-100">
                                    {doc.name}
                                  </span>
                                )}
                                {doc.errorMessage && (
                                  <p className="mt-0.5 max-w-[280px] truncate text-[11px] text-red-300">
                                    {doc.errorMessage}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-zinc-300">
                            {doc.fileTypeLabel}
                          </td>
                          <td className="px-4 py-3 text-zinc-300">
                            {doc.chunkCount || 0} chunks
                            {typeof doc.pageCount === "number" && doc.pageCount > 0
                              ? ` · ${doc.pageCount}p`
                              : ""}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}
                            >
                              <BadgeIcon
                                size={11}
                                className={isSpinning ? "animate-spin" : ""}
                              />
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-zinc-400">
                            {formatDate(doc.lastIndexedAt || doc.updatedAt)}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                title="Re-index document"
                                disabled={!ragConfigured || isSpinning}
                                onClick={() => handleReindexOne(doc)}
                                className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-zinc-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
                              >
                                <RefreshCcw size={13} />
                              </button>
                              <button
                                type="button"
                                title="Remove from Knowledge Base"
                                disabled={deletingId === doc.id}
                                onClick={() => handleDelete(doc)}
                                className="rounded-lg border border-red-400/20 bg-red-500/10 p-1.5 text-red-300 transition hover:bg-red-500/20 disabled:opacity-40"
                              >
                                {deletingId === doc.id ? (
                                  <Loader2 size={13} className="animate-spin" />
                                ) : (
                                  <Trash2 size={13} />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {pagination.totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-white/10 px-4 py-3 text-xs text-zinc-400">
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} docs)
                </span>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    className={ghostBtn}
                    disabled={pagination.page <= 1}
                    onClick={() => loadAll(pagination.page - 1, appliedSearch)}
                  >
                    <ChevronLeft size={14} />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className={ghostBtn}
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => loadAll(pagination.page + 1, appliedSearch)}
                  >
                    <ChevronRight size={14} />
                  </Button>
                </div>
              </div>
            )}
          </section>
        ) : (
          /* Chat with Drive Tab */
          <section className={`flex h-[68vh] min-h-[480px] flex-col overflow-hidden rounded-2xl ${darkPanel}`}>
            {/* Optional document scope bar */}
            {completedDocs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 px-4 py-2.5 text-[11px]">
                <span className="mr-1 text-zinc-400">Scope:</span>
                <button
                  type="button"
                  onClick={() => setSelectedDocScope([])}
                  className={`rounded-full border px-2.5 py-0.5 transition ${
                    selectedDocScope.length === 0
                      ? "border-sky-400/40 bg-sky-500/20 text-sky-200"
                      : "border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white"
                  }`}
                >
                  All indexed docs
                </button>
                {completedDocs.slice(0, 8).map((doc) => {
                  const active = selectedDocScope.includes(doc.id);
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => toggleDocScope(doc.id)}
                      className={`max-w-[180px] truncate rounded-full border px-2.5 py-0.5 transition ${
                        active
                          ? "border-sky-400/40 bg-sky-500/20 text-sky-200"
                          : "border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white"
                      }`}
                    >
                      {doc.name}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Messages */}
            <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
              {chatMessages.length === 0 ? (
                <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-sky-400/25 bg-sky-500/10 text-sky-300">
                    <Sparkles size={22} />
                  </div>
                  <h2 className="text-lg font-semibold text-white">
                    Ask anything about your Google Drive
                  </h2>
                  <p className="mt-1 text-xs text-zinc-400">
                    Answers are grounded strictly in your indexed documents with clickable source citations.
                  </p>
                  <div className="mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                    {SUGGESTED_QUESTIONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={!ragConfigured}
                        onClick={() => handleAsk(q)}
                        className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-left text-xs text-zinc-300 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-4">
                  {chatMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${
                        msg.role === "user" ? "justify-end" : "justify-start"
                      }`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                          msg.role === "user"
                            ? "bg-white/[0.1] text-white"
                            : msg.isError
                              ? "border border-red-400/25 bg-red-500/10 text-red-200"
                              : "border border-white/10 bg-white/[0.04] text-zinc-100"
                        }`}
                      >
                        {msg.role === "assistant" ? (
                          <>
                            <ChatMarkdown content={msg.content} />
                            <SourcesAccordion sources={msg.sources} />
                            {!msg.isError && typeof msg.latencyMs === "number" && (
                              <p className="mt-2 text-[10px] text-zinc-500">
                                {msg.retrievedChunks || 0} chunk(s) retrieved ·{" "}
                                {(msg.latencyMs / 1000).toFixed(2)}s
                              </p>
                            )}
                          </>
                        ) : (
                          <p className="whitespace-pre-wrap">{msg.content}</p>
                        )}
                      </div>
                    </div>
                  ))}

                  {chatLoading && (
                    <div className="flex justify-start">
                      <div className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-xs text-zinc-300">
                        <Loader2 size={14} className="animate-spin text-sky-300" />
                        Searching indexed documents...
                      </div>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>
              )}
            </div>

            {/* Composer */}
            <div className="border-t border-white/10 p-3 sm:p-4">
              <div className="mx-auto flex max-w-3xl items-end gap-2">
                {chatMessages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setChatMessages([])}
                    title="Clear conversation"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-400 transition hover:bg-white/10 hover:text-white"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <Textarea
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleAsk();
                    }
                  }}
                  rows={1}
                  placeholder={
                    ragConfigured
                      ? "Ask a question about your indexed Drive documents..."
                      : `Configure ${missingEnvVars.join(", ") || "GEMINI_API_KEY"} to start chatting...`
                  }
                  disabled={!ragConfigured || chatLoading}
                  className="min-h-[42px] max-h-32 resize-none rounded-xl border-white/10 bg-white/[0.04] text-sm text-white placeholder:text-zinc-500"
                />
                <Button
                  type="button"
                  disabled={!ragConfigured || chatLoading || !chatInput.trim()}
                  onClick={() => handleAsk()}
                  className="h-10 w-10 shrink-0 rounded-xl bg-white p-0 text-zinc-900 hover:bg-zinc-200 disabled:opacity-40"
                  aria-label="Send question"
                >
                  <ArrowUp size={17} />
                </Button>
              </div>
            </div>
          </section>
        )}
      </div>

      <DrivePickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onIndexed={(res) => {
          setBanner({
            type: "success",
            text: res?.message || "Documents queued for indexing.",
          });
          loadAll(1, appliedSearch);
        }}
      />
    </div>
  );
}
