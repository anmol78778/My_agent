import crypto from "node:crypto";

const DEFAULT_SEPARATORS = ["\n\n", "\n", ". ", "! ", "? ", "; ", ", ", " ", ""];

export const cleanDocumentText = (raw) =>
  String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export const computeContentHash = (text) =>
  crypto.createHash("sha256").update(String(text || "")).digest("hex");

/**
 * RecursiveCharacterTextSplitter (zero-dependency ESM implementation following
 * LangChain's exact recursive separator hierarchy with overlap).
 */
export const splitTextRecursively = (
  text,
  { chunkSize = 1000, chunkOverlap = 200, separators = DEFAULT_SEPARATORS } = {}
) => {
  const cleaned = cleanDocumentText(text);
  if (!cleaned) return [];

  const safeOverlap = Math.min(chunkOverlap, Math.floor(chunkSize * 0.5));

  const mergeSplits = (splits, sep) => {
    const docs = [];
    const current = [];
    let total = 0;
    const sepLen = sep.length;

    for (const piece of splits) {
      const len = piece.length;
      if (total + len + (current.length > 0 ? sepLen : 0) > chunkSize) {
        if (current.length > 0) {
          const joined = current.join(sep).trim();
          if (joined) docs.push(joined);

          // Retain tail overlap
          while (
            total > safeOverlap ||
            (total + len + (current.length > 0 ? sepLen : 0) > chunkSize && total > 0)
          ) {
            const removed = current.shift();
            total -= removed.length + (current.length > 0 ? sepLen : 0);
          }
        }
      }
      current.push(piece);
      total += len + (current.length > 1 ? sepLen : 0);
    }

    if (current.length > 0) {
      const joined = current.join(sep).trim();
      if (joined) docs.push(joined);
    }
    return docs;
  };

  const recurse = (input, sepList) => {
    if (input.length <= chunkSize) return [input];

    let chosenSep = sepList[sepList.length - 1] ?? "";
    let nextSeps = [];
    for (let i = 0; i < sepList.length; i += 1) {
      const sep = sepList[i];
      if (sep === "" || input.includes(sep)) {
        chosenSep = sep;
        nextSeps = sepList.slice(i + 1);
        break;
      }
    }

    const parts = chosenSep === "" ? [...input] : input.split(chosenSep);
    const goodSplits = [];
    const out = [];

    for (const part of parts) {
      if (part.length < chunkSize || nextSeps.length === 0) {
        goodSplits.push(part);
      } else {
        if (goodSplits.length > 0) {
          out.push(...mergeSplits(goodSplits, chosenSep));
          goodSplits.length = 0;
        }
        out.push(...recurse(part, nextSeps));
      }
    }

    if (goodSplits.length > 0) {
      out.push(...mergeSplits(goodSplits, chosenSep));
    }

    return out;
  };

  return recurse(cleaned, separators).filter(Boolean);
};

/**
 * Split extracted pages into metadata-rich RAG chunks, preserving exact pageNumber
 * whenever the parser returned per-page content (e.g., PDF).
 */
export const chunkDocumentPages = ({
  pages = [],
  metadata = {},
  chunkSize = 1000,
  chunkOverlap = 200,
  maxChunks = 250,
}) => {
  const chunks = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const cleaned = cleanDocumentText(page?.text || "");
    if (!cleaned) continue;

    const pieces = splitTextRecursively(cleaned, { chunkSize, chunkOverlap });
    for (const text of pieces) {
      if (chunks.length >= maxChunks) break;
      chunks.push({
        text,
        metadata: {
          userId: String(metadata.userId),
          documentId: String(metadata.documentId),
          documentName: metadata.documentName || "Untitled",
          mimeType: metadata.mimeType || "text/plain",
          pageNumber:
            typeof page.pageNumber === "number" && page.pageNumber > 0
              ? page.pageNumber
              : null,
          chunkIndex,
          sourceUrl: metadata.sourceUrl || null,
          lastModifiedTime: metadata.lastModifiedTime || null,
        },
      });
      chunkIndex += 1;
    }
    if (chunks.length >= maxChunks) break;
  }

  return chunks;
};
