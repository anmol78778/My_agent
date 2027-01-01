import { google } from "googleapis";
import { cleanDocumentText } from "./textSplitter.js";

export const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";
export const GOOGLE_SHEET_MIME = "application/vnd.google-apps.spreadsheet";
export const GOOGLE_SLIDE_MIME = "application/vnd.google-apps.presentation";
export const GOOGLE_FOLDER_MIME = "application/vnd.google-apps.folder";
export const PDF_MIME = "application/pdf";
export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const GOOGLE_EXPORT_MAP = new Map([
  [GOOGLE_DOC_MIME, { exportMime: "text/plain", label: "Google Doc" }],
  [GOOGLE_SHEET_MIME, { exportMime: "text/csv", label: "Google Sheet" }],
  [GOOGLE_SLIDE_MIME, { exportMime: "text/plain", label: "Google Slides" }],
]);

const TEXT_MIMES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/tab-separated-values",
  "application/json",
  "application/xml",
]);

export const isSupportedDriveMime = (mimeType = "") =>
  GOOGLE_EXPORT_MAP.has(mimeType) ||
  mimeType === PDF_MIME ||
  mimeType === DOCX_MIME ||
  TEXT_MIMES.has(mimeType) ||
  mimeType.startsWith("text/");

export const getFileTypeLabel = (mimeType = "") => {
  if (GOOGLE_EXPORT_MAP.has(mimeType)) return GOOGLE_EXPORT_MAP.get(mimeType).label;
  if (mimeType === PDF_MIME) return "PDF";
  if (mimeType === DOCX_MIME) return "DOCX";
  if (mimeType === "text/markdown") return "Markdown";
  if (mimeType === "text/csv") return "CSV";
  if (mimeType === "application/json") return "JSON";
  if (mimeType === GOOGLE_FOLDER_MIME) return "Folder";
  if (mimeType.startsWith("text/")) return "Text";
  return "Document";
};

/**
 * Parse a PDF Buffer into per-page text array using unpdf (modern PDF.js, ESM-native).
 * Returns exact 1-indexed pageNumber for accurate source citations.
 */
export const parsePdfBuffer = async (buffer) => {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const uint8 = new Uint8Array(buffer);
  const proxy = await getDocumentProxy(uint8);
  try {
    const result = await extractText(proxy, { mergePages: false });
    const rawPages = Array.isArray(result?.text)
      ? result.text
      : [String(result?.text || "")];

    const pages = rawPages
      .map((pageText, idx) => ({
        pageNumber: idx + 1,
        text: cleanDocumentText(pageText),
      }))
      .filter((p) => p.text.length > 0);

    return {
      pages,
      pageCount: rawPages.length,
      fullText: pages.map((p) => p.text).join("\n\n"),
    };
  } finally {
    await proxy.destroy?.().catch(() => {});
  }
};

/**
 * Parse a DOCX Buffer into clean text using mammoth.
 * DOCX has no fixed page layout, so pageNumber is intentionally omitted (null).
 */
export const parseDocxBuffer = async (buffer) => {
  const mammothModule = await import("mammoth");
  const mammoth = mammothModule.default || mammothModule;
  const result = await mammoth.extractRawText({ buffer });
  const text = cleanDocumentText(result?.value || "");
  return {
    pages: text ? [{ pageNumber: null, text }] : [],
    pageCount: null,
    fullText: text,
  };
};

/**
 * Parse a plain text / Markdown / CSV / JSON buffer.
 */
export const parseTextBuffer = (buffer) => {
  const text = cleanDocumentText(buffer.toString("utf8"));
  return {
    pages: text ? [{ pageNumber: null, text }] : [],
    pageCount: null,
    fullText: text,
  };
};

/**
 * Download or export a Google Drive file safely and extract normalized text pages.
 * Strictly checks supported MIME types and maxFileSizeBytes before downloading.
 */
export const downloadAndParseDriveFile = async ({
  oauthClient,
  fileMeta,
  maxFileSizeBytes,
}) => {
  const drive = google.drive({ version: "v3", auth: oauthClient });
  const mimeType = fileMeta?.mimeType || "";
  const fileId = fileMeta?.id;
  const sizeBytes = fileMeta?.size ? Number(fileMeta.size) : 0;

  if (!isSupportedDriveMime(mimeType)) {
    throw new Error(
      `Unsupported file format (${mimeType || "unknown"}). Supported formats: PDF, DOCX, TXT, Markdown, CSV, JSON, and Google Docs/Sheets/Slides.`
    );
  }

  if (sizeBytes > 0 && sizeBytes > maxFileSizeBytes) {
    const mb = Math.round(maxFileSizeBytes / (1024 * 1024));
    throw new Error(
      `File "${fileMeta.name}" exceeds the ${mb} MB indexing limit.`
    );
  }

  // Google Workspace native files (Docs, Sheets, Slides) must be exported
  if (GOOGLE_EXPORT_MAP.has(mimeType)) {
    const { exportMime } = GOOGLE_EXPORT_MAP.get(mimeType);
    const resp = await drive.files.export(
      { fileId, mimeType: exportMime },
      { responseType: "arraybuffer", timeout: 30_000 }
    );
    const buf = Buffer.from(resp.data);
    if (buf.length > maxFileSizeBytes) {
      throw new Error(`Exported document "${fileMeta.name}" exceeds size limit.`);
    }
    return parseTextBuffer(buf);
  }

  // Binary / text files (PDF, DOCX, TXT, MD, CSV, JSON)
  const resp = await drive.files.get(
    { fileId, alt: "media" },
    { responseType: "arraybuffer", timeout: 45_000 }
  );
  const buffer = Buffer.from(resp.data);

  if (buffer.length > maxFileSizeBytes) {
    throw new Error(`File "${fileMeta.name}" exceeds size limit.`);
  }

  if (mimeType === PDF_MIME) {
    // Magic bytes sanity check (%PDF-)
    const header = buffer.subarray(0, 5).toString("ascii");
    if (!header.startsWith("%PDF-")) {
      throw new Error(`File "${fileMeta.name}" is not a valid PDF document.`);
    }
    return parsePdfBuffer(buffer);
  }

  if (mimeType === DOCX_MIME) {
    return parseDocxBuffer(buffer);
  }

  return parseTextBuffer(buffer);
};
