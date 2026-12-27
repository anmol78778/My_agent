import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  Edit3,
  ExternalLink,
  FileText,
  Globe,
  HelpCircle,
  Info,
  Loader2,
  Mail,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { FaInstagram } from "react-icons/fa";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ACTION_TOOL_META } from "@/lib/tools";

const EDITABLE_TOOLS = new Set([
  "send_email",
  "create_calendar_event",
  "create_drive_file",
  "publish_instagram_image",
]);

const SOURCE_ICONS = {
  email: Mail,
  file: FileText,
  event: Calendar,
  web: Globe,
  instagram: FaInstagram,
};

const getInitialDraft = (action) => {
  const args = action?.finalArgs || action?.args || {};
  switch (action?.name) {
    case "send_email":
      return {
        to: args.to || "",
        cc: args.cc || "",
        bcc: args.bcc || "",
        subject: args.subject || "",
        body: args.body || "",
      };
    case "create_calendar_event":
      return {
        summary: args.summary || "",
        startDateTime: args.startDateTime || "",
        endDateTime: args.endDateTime || "",
        location: args.location || "",
        attendees: Array.isArray(args.attendees) ? args.attendees.join(", ") : "",
      };
    case "create_drive_file":
      return {
        name: args.name || "",
        content: args.content || "",
      };
    case "publish_instagram_image":
      return {
        imageUrl: args.imageUrl || "",
        caption: args.caption || "",
      };
    default:
      return {};
  }
};

const buildEditedFieldsDiff = (action, draft) => {
  const original = action?.originalArgs || action?.args || {};
  const diff = {};
  if (!EDITABLE_TOOLS.has(action?.name)) return null;

  if (action.name === "send_email") {
    for (const key of ["to", "cc", "bcc", "subject", "body"]) {
      if ((draft[key] ?? "").trim() !== String(original[key] ?? "").trim()) {
        diff[key] = (draft[key] ?? "").trim();
      }
    }
  } else if (action.name === "create_calendar_event") {
    for (const key of ["summary", "startDateTime", "endDateTime", "location"]) {
      if ((draft[key] ?? "").trim() !== String(original[key] ?? "").trim()) {
        diff[key] = (draft[key] ?? "").trim();
      }
    }
    const origAttendees = Array.isArray(original.attendees)
      ? original.attendees.join(", ")
      : "";
    if ((draft.attendees ?? "").trim() !== origAttendees.trim()) {
      diff.attendees = (draft.attendees ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
  } else if (action.name === "create_drive_file") {
    for (const key of ["name", "content"]) {
      if ((draft[key] ?? "") !== String(original[key] ?? "")) {
        diff[key] = draft[key] ?? "";
      }
    }
  } else if (action.name === "publish_instagram_image") {
    for (const key of ["imageUrl", "caption"]) {
      if ((draft[key] ?? "").trim() !== String(original[key] ?? "").trim()) {
        diff[key] = (draft[key] ?? "").trim();
      }
    }
  }

  return Object.keys(diff).length > 0 ? diff : null;
};

const validateDraftLocally = (toolName, draft) => {
  const errs = {};
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (toolName === "send_email") {
    if (!draft.to?.trim() || !emailRegex.test(draft.to.trim())) {
      errs.to = "Enter a valid recipient email address.";
    }
    if (draft.cc?.trim() && !emailRegex.test(draft.cc.trim())) {
      errs.cc = "Enter a valid CC email address.";
    }
    if (draft.bcc?.trim() && !emailRegex.test(draft.bcc.trim())) {
      errs.bcc = "Enter a valid BCC email address.";
    }
    if (!draft.subject?.trim()) errs.subject = "Subject is required.";
    if (!draft.body?.trim()) errs.body = "Body is required.";
  } else if (toolName === "create_calendar_event") {
    if (!draft.summary?.trim()) errs.summary = "Event title is required.";
    const start = new Date(draft.startDateTime);
    const end = new Date(draft.endDateTime);
    if (!draft.startDateTime?.trim() || Number.isNaN(start.getTime())) {
      errs.startDateTime = "Use ISO 8601 datetime with offset (e.g. +05:30).";
    }
    if (!draft.endDateTime?.trim() || Number.isNaN(end.getTime())) {
      errs.endDateTime = "Use ISO 8601 datetime with offset (e.g. +05:30).";
    } else if (!Number.isNaN(start.getTime()) && end <= start) {
      errs.endDateTime = "End time must be after start time.";
    }
    if (draft.attendees?.trim()) {
      const list = draft.attendees
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const invalid = list.find((e) => !emailRegex.test(e));
      if (invalid) errs.attendees = `Invalid attendee email: ${invalid}`;
    }
  } else if (toolName === "create_drive_file") {
    if (!draft.name?.trim()) errs.name = "File name is required.";
  } else if (toolName === "publish_instagram_image") {
    try {
      const parsed = new URL((draft.imageUrl || "").trim());
      if (parsed.protocol !== "https:") {
        errs.imageUrl = "Image URL must start with https://";
      }
    } catch {
      errs.imageUrl = "Enter a valid public https:// image URL.";
    }
  }

  return errs;
};

const formatDisplayTime = (raw) => {
  if (!raw) return "";
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return String(raw);
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
};

function ActionItemCard({
  action,
  isMulti,
  resolved,
  editing,
  draft,
  selectedApprove,
  fieldErrors,
  extraFlags,
  onStartEdit,
  onCancelEdit,
  onDraftChange,
  onToggleDecision,
}) {
  const meta = ACTION_TOOL_META[action?.name] || {
    title: action?.name || "Tool Action",
    subtitle: "Agent Action",
    accent: "text-violet-300 border-violet-400/20 bg-violet-500/10",
  };
  const canEdit = !resolved && EDITABLE_TOOLS.has(action?.name);
  const displayArgs = action?.finalArgs || action?.args || {};
  const flags = extraFlags || action?.flags || [];
  const sources = Array.isArray(action?.sources) ? action.sources : [];
  const displayMeta = action?.displayMeta || null;
  const isDelete =
    action?.name === "delete_calendar_event" ||
    action?.name === "delete_drive_file";

  const fieldErrorCls = "mt-1 text-[11px] text-red-300";
  const editInputCls =
    "h-8 rounded-lg border-white/15 bg-black/40 text-xs text-white placeholder:text-zinc-500";

  return (
    <div
      className={`rounded-xl border p-3.5 transition ${
        isMulti && !resolved && !selectedApprove
          ? "border-red-400/25 bg-red-500/[0.04]"
          : "border-white/10 bg-black/25"
      }`}
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {isDelete && <Trash2 size={13} className="text-red-300" />}
          <span className="text-xs font-semibold text-white">{meta.title}</span>
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${meta.accent}`}
          >
            {meta.subtitle}
          </span>
          {action?.edited && (
            <span className="rounded-full border border-sky-400/25 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300">
              Edited
            </span>
          )}
          {resolved && action?.status && action.status !== "pending" && (
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                action.status === "approved"
                  ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-300"
                  : "border-red-400/25 bg-red-500/10 text-red-300"
              }`}
            >
              {action.status === "approved" ? "Approved" : "Rejected"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isMulti && !resolved && (
            <div className="flex rounded-lg border border-white/10 bg-black/30 p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => onToggleDecision(true)}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  selectedApprove
                    ? "bg-emerald-500 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Approve
              </button>
              <button
                type="button"
                onClick={() => onToggleDecision(false)}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  !selectedApprove
                    ? "bg-red-500/80 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Reject
              </button>
            </div>
          )}

          {canEdit && !editing && (
            <button
              type="button"
              onClick={onStartEdit}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-200 transition hover:bg-white/10 hover:text-white"
            >
              <Edit3 size={11} /> Edit
            </button>
          )}
          {canEdit && editing && (
            <button
              type="button"
              onClick={onCancelEdit}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
            >
              <X size={11} /> Cancel edit
            </button>
          )}
        </div>
      </div>

      {/* Feature 2: Agent's explanation ("Why") */}
      {action?.reason && (
        <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-violet-400/20 bg-violet-500/[0.07] px-2.5 py-2 text-[11px] leading-relaxed text-violet-100">
          <Info size={13} className="mt-0.5 shrink-0 text-violet-300" />
          <div>
            <span className="font-semibold text-violet-300">
              Agent&apos;s explanation:{" "}
            </span>
            <span>{action.reason}</span>
          </div>
        </div>
      )}

      {/* Feature 3: Code-computed Warning Flags */}
      {flags.length > 0 && (
        <div className="mt-2.5 space-y-1.5">
          {flags.map((flag, idx) => (
            <div
              key={flag.key || idx}
              className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] leading-snug ${
                flag.unverified
                  ? "border-zinc-400/25 bg-zinc-500/10 text-zinc-200"
                  : "border-amber-400/30 bg-amber-500/10 text-amber-100"
              }`}
            >
              {flag.unverified ? (
                <HelpCircle size={13} className="mt-0.5 shrink-0 text-zinc-300" />
              ) : (
                <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-300" />
              )}
              <div>
                <p className="font-semibold">
                  {flag.unverified ? `Could not verify — ${flag.title}` : flag.title}
                </p>
                {flag.message && (
                  <p className="mt-0.5 opacity-90">{flag.message}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main Content: View Mode or Edit Mode */}
      <div className="mt-3 space-y-2 text-xs text-zinc-300">
        {editing && action?.name === "send_email" && (
          <div className="space-y-2">
            <div>
              <label className="text-[11px] text-zinc-400">To</label>
              <Input
                value={draft.to}
                onChange={(e) => onDraftChange("to", e.target.value)}
                className={`${editInputCls} mt-0.5`}
              />
              {fieldErrors.to && <p className={fieldErrorCls}>{fieldErrors.to}</p>}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label className="text-[11px] text-zinc-400">CC (optional)</label>
                <Input
                  value={draft.cc}
                  onChange={(e) => onDraftChange("cc", e.target.value)}
                  className={`${editInputCls} mt-0.5`}
                />
                {fieldErrors.cc && <p className={fieldErrorCls}>{fieldErrors.cc}</p>}
              </div>
              <div>
                <label className="text-[11px] text-zinc-400">BCC (optional)</label>
                <Input
                  value={draft.bcc}
                  onChange={(e) => onDraftChange("bcc", e.target.value)}
                  className={`${editInputCls} mt-0.5`}
                />
                {fieldErrors.bcc && <p className={fieldErrorCls}>{fieldErrors.bcc}</p>}
              </div>
            </div>
            <div>
              <label className="text-[11px] text-zinc-400">Subject</label>
              <Input
                value={draft.subject}
                onChange={(e) => onDraftChange("subject", e.target.value)}
                className={`${editInputCls} mt-0.5`}
              />
              {fieldErrors.subject && (
                <p className={fieldErrorCls}>{fieldErrors.subject}</p>
              )}
            </div>
            <div>
              <label className="text-[11px] text-zinc-400">Body</label>
              <Textarea
                rows={4}
                value={draft.body}
                onChange={(e) => onDraftChange("body", e.target.value)}
                className="mt-0.5 rounded-lg border-white/15 bg-black/40 text-xs text-white"
              />
              {fieldErrors.body && <p className={fieldErrorCls}>{fieldErrors.body}</p>}
            </div>
          </div>
        )}

        {editing && action?.name === "create_calendar_event" && (
          <div className="space-y-2">
            <div>
              <label className="text-[11px] text-zinc-400">Title (summary)</label>
              <Input
                value={draft.summary}
                onChange={(e) => onDraftChange("summary", e.target.value)}
                className={`${editInputCls} mt-0.5`}
              />
              {fieldErrors.summary && (
                <p className={fieldErrorCls}>{fieldErrors.summary}</p>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label className="text-[11px] text-zinc-400">
                  Start (ISO with offset)
                </label>
                <Input
                  value={draft.startDateTime}
                  onChange={(e) => onDraftChange("startDateTime", e.target.value)}
                  className={`${editInputCls} mt-0.5 font-mono text-[11px]`}
                />
                {fieldErrors.startDateTime && (
                  <p className={fieldErrorCls}>{fieldErrors.startDateTime}</p>
                )}
              </div>
              <div>
                <label className="text-[11px] text-zinc-400">
                  End (ISO with offset)
                </label>
                <Input
                  value={draft.endDateTime}
                  onChange={(e) => onDraftChange("endDateTime", e.target.value)}
                  className={`${editInputCls} mt-0.5 font-mono text-[11px]`}
                />
                {fieldErrors.endDateTime && (
                  <p className={fieldErrorCls}>{fieldErrors.endDateTime}</p>
                )}
              </div>
            </div>
            <div>
              <label className="text-[11px] text-zinc-400">Location (optional)</label>
              <Input
                value={draft.location}
                onChange={(e) => onDraftChange("location", e.target.value)}
                className={`${editInputCls} mt-0.5`}
              />
            </div>
            <div>
              <label className="text-[11px] text-zinc-400">
                Attendees (comma-separated emails)
              </label>
              <Input
                value={draft.attendees}
                onChange={(e) => onDraftChange("attendees", e.target.value)}
                className={`${editInputCls} mt-0.5`}
              />
              {fieldErrors.attendees && (
                <p className={fieldErrorCls}>{fieldErrors.attendees}</p>
              )}
            </div>
          </div>
        )}

        {editing && action?.name === "create_drive_file" && (
          <div className="space-y-2">
            <div>
              <label className="text-[11px] text-zinc-400">File Name</label>
              <Input
                value={draft.name}
                onChange={(e) => onDraftChange("name", e.target.value)}
                className={`${editInputCls} mt-0.5`}
              />
              {fieldErrors.name && <p className={fieldErrorCls}>{fieldErrors.name}</p>}
            </div>
            <div>
              <label className="text-[11px] text-zinc-400">Content</label>
              <Textarea
                rows={4}
                value={draft.content}
                onChange={(e) => onDraftChange("content", e.target.value)}
                className="mt-0.5 rounded-lg border-white/15 bg-black/40 text-xs text-white"
              />
            </div>
          </div>
        )}

        {editing && action?.name === "publish_instagram_image" && (
          <div className="space-y-2">
            <div>
              <label className="text-[11px] text-zinc-400">Image URL (HTTPS)</label>
              <Input
                value={draft.imageUrl}
                onChange={(e) => onDraftChange("imageUrl", e.target.value)}
                className={`${editInputCls} mt-0.5`}
              />
              {fieldErrors.imageUrl && (
                <p className={fieldErrorCls}>{fieldErrors.imageUrl}</p>
              )}
            </div>
            <div>
              <label className="text-[11px] text-zinc-400">Caption</label>
              <Textarea
                rows={3}
                value={draft.caption}
                onChange={(e) => onDraftChange("caption", e.target.value)}
                className="mt-0.5 rounded-lg border-white/15 bg-black/40 text-xs text-white"
              />
            </div>
          </div>
        )}

        {/* VIEW MODE */}
        {!editing && action?.name === "send_email" && (
          <>
            <p className="break-all">
              <span className="text-zinc-500">To:</span> {displayArgs.to}
            </p>
            {displayArgs.cc && (
              <p className="break-all">
                <span className="text-zinc-500">CC:</span> {displayArgs.cc}
              </p>
            )}
            {displayArgs.bcc && (
              <p className="break-all">
                <span className="text-zinc-500">BCC:</span> {displayArgs.bcc}
              </p>
            )}
            <p>
              <span className="text-zinc-500">Subject:</span> {displayArgs.subject}
            </p>
            <p className="whitespace-pre-wrap rounded-lg border border-white/5 bg-white/[0.03] p-2.5 text-zinc-200">
              {displayArgs.body}
            </p>
          </>
        )}

        {!editing && action?.name === "create_calendar_event" && (
          <>
            <p>
              <span className="text-zinc-500">Title:</span> {displayArgs.summary}
            </p>
            <p>
              <span className="text-zinc-500">Start:</span>{" "}
              {formatDisplayTime(displayArgs.startDateTime)}
            </p>
            <p>
              <span className="text-zinc-500">End:</span>{" "}
              {formatDisplayTime(displayArgs.endDateTime)}
            </p>
            {displayArgs.location && (
              <p>
                <span className="text-zinc-500">Location:</span>{" "}
                {displayArgs.location}
              </p>
            )}
            {Array.isArray(displayArgs.attendees) &&
              displayArgs.attendees.length > 0 && (
                <p className="break-all">
                  <span className="text-zinc-500">Attendees:</span>{" "}
                  {displayArgs.attendees.join(", ")}
                </p>
              )}
          </>
        )}

        {action?.name === "delete_calendar_event" && (
          <div className="space-y-1 rounded-lg border border-red-400/15 bg-red-500/[0.05] p-2.5">
            <p className="font-medium text-white">
              {displayMeta?.title || displayArgs.summary || "(Unknown event title)"}
            </p>
            {(displayMeta?.start || displayMeta?.end) && (
              <p className="text-[11px] text-zinc-300">
                {formatDisplayTime(displayMeta.start)}
                {displayMeta.end ? ` → ${formatDisplayTime(displayMeta.end)}` : ""}
              </p>
            )}
            {displayMeta?.location && (
              <p className="text-[11px] text-zinc-400">{displayMeta.location}</p>
            )}
            {displayMeta?.unverified && (
              <p className="flex items-center gap-1 text-[11px] text-amber-200">
                <HelpCircle size={11} /> {displayMeta.note || "Could not verify event details."}
              </p>
            )}
            <p className="font-mono text-[10px] text-zinc-500">
              Event ID: {displayArgs.eventId}
            </p>
          </div>
        )}

        {!editing && action?.name === "create_drive_file" && (
          <>
            <p>
              <span className="text-zinc-500">Name:</span> {displayArgs.name}
            </p>
            <p>
              <span className="text-zinc-500">Type:</span>{" "}
              {displayArgs.mimeType || "application/vnd.google-apps.document"}
            </p>
            {displayArgs.content && (
              <p className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/5 bg-white/[0.03] p-2 text-zinc-200">
                {displayArgs.content}
              </p>
            )}
          </>
        )}

        {action?.name === "delete_drive_file" && (
          <div className="space-y-1 rounded-lg border border-red-400/15 bg-red-500/[0.05] p-2.5">
            <p className="font-medium text-white">
              {displayMeta?.name || displayArgs.name || "(Unknown file name)"}
            </p>
            {displayMeta?.mimeType && (
              <p className="text-[11px] text-zinc-400">{displayMeta.mimeType}</p>
            )}
            {displayMeta?.unverified && (
              <p className="flex items-center gap-1 text-[11px] text-amber-200">
                <HelpCircle size={11} /> {displayMeta.note || "Could not verify file metadata."}
              </p>
            )}
            <p className="text-[11px] text-zinc-400">
              Moves file to Trash (recoverable in Google Drive).
            </p>
            <p className="font-mono text-[10px] text-zinc-500">
              File ID: {displayArgs.fileId}
            </p>
          </div>
        )}

        {!editing && action?.name === "publish_instagram_image" && (
          <>
            {displayArgs.imageUrl && (
              <img
                src={displayArgs.imageUrl}
                alt="Instagram preview"
                className="max-h-48 w-full rounded-lg border border-white/10 object-cover"
              />
            )}
            {displayArgs.caption && (
              <p className="whitespace-pre-wrap text-zinc-200">
                <span className="text-zinc-500">Caption:</span>{" "}
                {displayArgs.caption}
              </p>
            )}
          </>
        )}

        {!ACTION_TOOL_META[action?.name] && (
          <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-zinc-300">
            {JSON.stringify(displayArgs, null, 2)}
          </pre>
        )}
      </div>

      {/* Feature 2: Deterministic "Data used" chips (never LLM-generated) */}
      {sources.length > 0 && (
        <div className="mt-3 border-t border-white/10 pt-2.5">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
            Data used
          </p>
          <div className="flex flex-wrap gap-1.5">
            {sources.map((src, idx) => {
              const Icon = SOURCE_ICONS[src.type] || FileText;
              const content = (
                <>
                  <Icon size={11} className="shrink-0 text-zinc-400" />
                  <span className="max-w-[180px] truncate">{src.label}</span>
                  {src.detail && (
                    <span className="hidden max-w-[120px] truncate text-zinc-500 sm:inline">
                      · {src.detail}
                    </span>
                  )}
                  {src.url && <ExternalLink size={10} className="shrink-0 text-zinc-500" />}
                </>
              );
              return src.url ? (
                <a
                  key={`${src.type}-${idx}`}
                  href={src.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                >
                  {content}
                </a>
              ) : (
                <span
                  key={`${src.type}-${idx}`}
                  className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300"
                >
                  {content}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Smarter Approval Card supporting Edit-before-Approve, Why & Data Used,
 * server-computed warning flags (with re-confirmation on new flags),
 * multiple pending actions per turn, and legacy pending actions.
 */
export function ApprovalCard({
  pendingActions = [],
  approvalResolved = false,
  approvalDecision = null,
  busy = false,
  onSubmitDecision,
}) {
  const isMulti = pendingActions.length > 1;

  const [editingIds, setEditingIds] = useState({});
  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(
      pendingActions.map((a, i) => [a.id || String(i), getInitialDraft(a)])
    )
  );
  const [decisions, setDecisions] = useState(() =>
    Object.fromEntries(pendingActions.map((a, i) => [a.id || String(i), true]))
  );
  const [fieldErrorsByAction, setFieldErrorsByAction] = useState({});
  const [generalError, setGeneralError] = useState("");
  const [reconfirmState, setReconfirmState] = useState(null); // { flagsByAction, flagKeys }

  const anyEdited = useMemo(
    () =>
      pendingActions.some((action, i) => {
        const key = action.id || String(i);
        return Boolean(buildEditedFieldsDiff(action, drafts[key] || {}));
      }),
    [pendingActions, drafts]
  );

  const handleStartEdit = (action, idx) => {
    const key = action.id || String(idx);
    setDrafts((prev) => ({ ...prev, [key]: getInitialDraft(action) }));
    setEditingIds((prev) => ({ ...prev, [key]: true }));
    setGeneralError("");
    setReconfirmState(null);
  };

  const handleCancelEdit = (action, idx) => {
    const key = action.id || String(idx);
    setDrafts((prev) => ({ ...prev, [key]: getInitialDraft(action) }));
    setEditingIds((prev) => ({ ...prev, [key]: false }));
    setFieldErrorsByAction((prev) => ({ ...prev, [key]: {} }));
    setGeneralError("");
    setReconfirmState(null);
  };

  const handleDraftChange = (key, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [key]: { ...(prev[key] || {}), [field]: value },
    }));
    setFieldErrorsByAction((prev) => ({
      ...prev,
      [key]: { ...(prev[key] || {}), [field]: undefined },
    }));
    setReconfirmState(null);
    setGeneralError("");
  };

  const submitWithMode = async ({ forceApproveAll = null, confirmFlagKeys = [] } = {}) => {
    if (busy || approvalResolved) return;
    setGeneralError("");

    const newErrors = {};
    let hasLocalErr = false;
    const actionsPayload = [];

    for (let i = 0; i < pendingActions.length; i += 1) {
      const action = pendingActions[i];
      const key = action.id || String(i);
      const isApproved =
        forceApproveAll !== null ? forceApproveAll : Boolean(decisions[key]);

      let editedFields = null;
      if (isApproved && editingIds[key]) {
        const draft = drafts[key] || {};
        const localErrs = validateDraftLocally(action.name, draft);
        if (Object.keys(localErrs).length > 0) {
          newErrors[key] = localErrs;
          hasLocalErr = true;
        }
        editedFields = buildEditedFieldsDiff(action, draft);
      }

      actionsPayload.push({
        actionId: action.id,
        approved: isApproved,
        ...(editedFields ? { editedFields } : {}),
        ...(confirmFlagKeys.length > 0 ? { confirmedFlagKeys: confirmFlagKeys } : {}),
      });
    }

    if (hasLocalErr) {
      setFieldErrorsByAction(newErrors);
      setGeneralError("Fix the highlighted field errors before approving.");
      return;
    }

    const res = await onSubmitDecision({
      actions: actionsPayload,
      approved: actionsPayload.some((a) => a.approved),
      editedFields: !isMulti ? actionsPayload[0]?.editedFields || null : null,
      actionId: !isMulti ? actionsPayload[0]?.actionId : undefined,
      confirmedFlagKeys: confirmFlagKeys,
    });

    if (res?.error) {
      if (res.code === "NEW_WARNING_FLAGS") {
        const allNewKeys = [
          ...new Set((res.flags || []).map((f) => f?.key).filter(Boolean)),
        ];
        setReconfirmState({
          message:
            res.message ||
            "Your edits triggered new warning flag(s). Confirm to proceed.",
          flagsByAction: res.flagsByAction || {
            [res.actionId || pendingActions[0]?.id || "0"]: res.flags || [],
          },
          flagKeys: allNewKeys,
        });
      } else {
        setGeneralError(res.message || "Could not process approval.");
        if (res.fieldErrors) {
          setFieldErrorsByAction(res.fieldErrors);
        }
      }
    } else {
      setEditingIds({});
      setReconfirmState(null);
    }
  };

  return (
    <div className="mt-4 space-y-3 rounded-2xl border border-amber-400/20 bg-amber-500/[0.06] p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-amber-200">
        <div className="flex items-center gap-2">
          <ShieldAlert size={15} />
          <span>
            {approvalResolved
              ? "Action Summary"
              : isMulti
                ? `Approval Required (${pendingActions.length} actions)`
                : "Approval Required"}
          </span>
        </div>
        {anyEdited && !approvalResolved && (
          <span className="rounded-full border border-sky-400/25 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-300">
            Unsaved edits
          </span>
        )}
      </div>

      <div className="space-y-2.5">
        {pendingActions.map((action, idx) => {
          const key = action.id || String(idx);
          return (
            <ActionItemCard
              key={key}
              action={action}
              isMulti={isMulti}
              resolved={approvalResolved}
              editing={Boolean(editingIds[key])}
              draft={drafts[key] || getInitialDraft(action)}
              selectedApprove={Boolean(decisions[key])}
              fieldErrors={fieldErrorsByAction[key] || {}}
              extraFlags={reconfirmState?.flagsByAction?.[key] || null}
              onStartEdit={() => handleStartEdit(action, idx)}
              onCancelEdit={() => handleCancelEdit(action, idx)}
              onDraftChange={(field, value) => handleDraftChange(key, field, value)}
              onToggleDecision={(val) =>
                setDecisions((prev) => ({ ...prev, [key]: val }))
              }
            />
          );
        })}
      </div>

      {/* Inline error message */}
      {generalError && (
        <p className="rounded-lg border border-red-400/25 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          {generalError}
        </p>
      )}

      {/* Re-confirmation banner when edits introduce new warning flags */}
      {reconfirmState && !approvalResolved && (
        <div className="rounded-xl border border-amber-400/40 bg-amber-500/15 p-3 text-xs text-amber-100">
          <p className="font-semibold">{reconfirmState.message}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                submitWithMode({
                  forceApproveAll: isMulti ? null : true,
                  confirmFlagKeys: reconfirmState.flagKeys,
                })
              }
              className="h-8 gap-1.5 rounded-lg bg-amber-400 px-3 text-xs font-semibold text-zinc-950 hover:bg-amber-300"
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              Confirm &amp; Execute Anyway
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setReconfirmState(null)}
              className="h-8 rounded-lg border border-white/15 px-3 text-xs text-zinc-200 hover:bg-white/10"
            >
              Keep editing
            </Button>
          </div>
        </div>
      )}

      {/* Footer buttons */}
      {approvalResolved ? (
        <p className="text-xs text-zinc-400">
          Status:{" "}
          <span
            className={
              approvalDecision === "approved"
                ? "text-emerald-300"
                : approvalDecision === "partial"
                  ? "text-sky-300"
                  : "text-red-300"
            }
          >
            {approvalDecision === "approved"
              ? "Approved"
              : approvalDecision === "partial"
                ? "Partially Approved"
                : "Cancelled"}
          </span>
        </p>
      ) : (
        <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
          <Button
            type="button"
            disabled={busy}
            onClick={() => submitWithMode({ forceApproveAll: isMulti ? null : true })}
            className="h-9 flex-1 gap-1.5 rounded-xl bg-emerald-500 text-xs font-medium text-white hover:bg-emerald-400"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
            {isMulti
              ? "Submit Decisions"
              : anyEdited
                ? "Save Edits & Approve"
                : "Approve & Execute"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => submitWithMode({ forceApproveAll: false })}
            className="h-9 gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-4 text-xs text-zinc-300 hover:bg-red-500/15 hover:text-red-200"
          >
            <X size={14} />
            {isMulti ? "Reject All" : "Reject"}
          </Button>
        </div>
      )}
    </div>
  );
}
