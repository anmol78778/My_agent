import { describe, expect, it } from "vitest";
import { createMemoryQdrantService } from "../services/rag/qdrantService.js";
import { createMongoVectorService } from "../services/rag/mongoVectorService.js";
import {
  getRagMissingEnvVars,
  getVectorStoreProvider,
  isRagConfigured,
} from "../services/rag/config.js";
import { createEmbeddingService } from "../services/rag/embeddingService.js";
import {
  deleteIndexedDocument,
  ingestSingleDocument,
  syncIndexedDocuments,
} from "../services/rag/ingestionService.js";
import { answerWithKnowledgeBase } from "../services/rag/ragService.js";
import { chunkDocumentPages } from "../services/rag/textSplitter.js";
import { APPROVAL_TOOL_NAMES, TOOL_IDS } from "../config/constants.js";
import {
  detectUntrustedContentInTurn,
  extractTurnSources,
} from "../services/approvalInspector.js";

// Simple deterministic bag-of-keywords embedding so semantic similarity tests run offline
const VOCAB = [
  "langgraph",
  "qdrant",
  "budget",
  "automateai",
  "redis",
  "mongodb",
  "gmail",
  "security",
  "alpha",
  "beta",
  "latency",
  "invoice",
];

const fakeEmbedText = (text) => {
  const lower = String(text || "").toLowerCase();
  const vec = VOCAB.map((word) => {
    const matches = lower.split(word).length - 1;
    return matches > 0 ? matches : 0.01;
  });
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
};

const createFakeEmbeddingService = (overrideFn = null) => ({
  getModelInfo: () => ({ model: "test-embed-v1", dimension: VOCAB.length }),
  async embedDocuments(texts) {
    if (overrideFn) return overrideFn(texts, "doc");
    return texts.map(fakeEmbedText);
  },
  async embedQuery(text) {
    if (overrideFn) {
      const out = await overrideFn([text], "query");
      return out[0];
    }
    return fakeEmbedText(text);
  },
});

const createMemoryDocumentStore = () => {
  let seq = 1;
  const rows = new Map();

  const matches = (row, filter = {}) => {
    if (filter._id !== undefined) {
      if (typeof filter._id === "object" && filter._id?.$in) {
        if (!filter._id.$in.map(String).includes(String(row._id))) return false;
      } else if (String(row._id) !== String(filter._id)) {
        return false;
      }
    }
    if (filter.userId !== undefined && String(row.userId) !== String(filter.userId)) {
      return false;
    }
    if (filter.driveFileId !== undefined && row.driveFileId !== filter.driveFileId) {
      return false;
    }
    return true;
  };

  const makeQuery = (val) => ({
    lean: async () => (val ? structuredClone(val) : null),
  });

  return {
    findOne(filter) {
      for (const row of rows.values()) {
        if (matches(row, filter)) return makeQuery(row);
      }
      return makeQuery(null);
    },
    find(filter) {
      const matched = [...rows.values()].filter((r) => matches(r, filter));
      return {
        lean: async () => structuredClone(matched),
      };
    },
    async findOneAndUpdate(filter, update, options = {}) {
      let existing = null;
      for (const row of rows.values()) {
        if (matches(row, filter)) {
          existing = row;
          break;
        }
      }
      if (!existing && options.upsert) {
        existing = {
          _id: `doc_${seq++}`,
          userId: String(filter.userId),
          driveFileId: filter.driveFileId,
          chunkCount: 0,
        };
        rows.set(existing._id, existing);
      }
      if (!existing) return null;
      if (update.$set) Object.assign(existing, update.$set);
      return structuredClone(existing);
    },
    async updateOne(filter, update) {
      for (const row of rows.values()) {
        if (matches(row, filter)) {
          if (update.$set) Object.assign(row, update.$set);
          return { modifiedCount: 1 };
        }
      }
      return { modifiedCount: 0 };
    },
    async deleteOne(filter) {
      for (const [id, row] of rows.entries()) {
        if (matches(row, filter)) {
          rows.delete(id);
          return { deletedCount: 1 };
        }
      }
      return { deletedCount: 0 };
    },
    all: () => [...rows.values()].map((r) => structuredClone(r)),
  };
};

const testConfig = () => ({
  chunkSize: 200,
  chunkOverlap: 40,
  topK: 5,
  scoreThreshold: 0.25,
  maxFileSizeBytes: 5 * 1024 * 1024,
  maxChunksPerDoc: 50,
});

describe("Chat with Google Drive — RAG Knowledge Assistant", () => {
  it("1. Indexes a multi-page PDF and preserves page numbers & metadata", async () => {
    const store = createMemoryDocumentStore();
    const qdrant = createMemoryQdrantService();
    const embedder = createFakeEmbeddingService();

    const fileMeta = {
      id: "drive_pdf_1",
      name: "AutomateAI Architecture.pdf",
      mimeType: "application/pdf",
      modifiedTime: "2026-12-01T10:00:00.000Z",
      webViewLink: "https://drive.google.com/file/d/drive_pdf_1/view",
      size: 12000,
    };

    const result = await ingestSingleDocument({
      userId: "user_a",
      fileMeta,
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => ({
        pages: [
          { pageNumber: 1, text: "AutomateAI overview built on Express and MongoDB." },
          { pageNumber: 2, text: "The orchestration layer uses LangGraph with Qdrant vector storage." },
        ],
        fullText:
          "AutomateAI overview built on Express and MongoDB.\nThe orchestration layer uses LangGraph with Qdrant vector storage.",
        pageCount: 2,
      }),
    });

    expect(result.status).toBe("indexed");
    expect(result.chunkCount).toBe(2);
    expect(result.pageCount).toBe(2);
    expect(qdrant.countPoints()).toBe(2);
  });

  it("2. Answers a question present in the PDF with accurate page citations", async () => {
    const store = createMemoryDocumentStore();
    const qdrant = createMemoryQdrantService();
    const embedder = createFakeEmbeddingService();

    await ingestSingleDocument({
      userId: "user_a",
      fileMeta: {
        id: "drive_pdf_1",
        name: "AutomateAI Architecture.pdf",
        mimeType: "application/pdf",
        modifiedTime: "2026-12-01T10:00:00.000Z",
        webViewLink: "https://drive.google.com/file/d/drive_pdf_1/view",
      },
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => ({
        pages: [
          { pageNumber: 4, text: "The project uses LangGraph and Qdrant for RAG orchestration." },
        ],
        fullText: "The project uses LangGraph and Qdrant for RAG orchestration.",
        pageCount: 4,
      }),
    });

    const resp = await answerWithKnowledgeBase({
      userId: "user_a",
      query: "Does the project use LangGraph and Qdrant?",
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      llmInvoke: async (messages) => {
        // Ensure retrieved text is wrapped as untrusted data
        expect(messages[1].content).toContain("<untrusted_document_context>");
        expect(messages[1].content).toContain("Page 4");
        return {
          content: "Yes, it uses LangGraph and Qdrant [Source 1].",
        };
      },
    });

    expect(resp.hasSufficientContext).toBe(true);
    expect(resp.answer).toContain("LangGraph");
    expect(resp.sources).toHaveLength(1);
    expect(resp.sources[0].documentName).toBe("AutomateAI Architecture.pdf");
    expect(resp.sources[0].pageNumber).toBe(4);
    expect(resp.sources[0].sourceUrl).toContain("drive_pdf_1");
  });

  it("3. Explicitly refuses when answer is not present in indexed documents", async () => {
    const qdrant = createMemoryQdrantService();
    const embedder = createFakeEmbeddingService();

    const resp = await answerWithKnowledgeBase({
      userId: "user_a",
      query: "What is the secret Mars launch budget?",
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: () => ({ ...testConfig(), scoreThreshold: 0.9 }),
      llmInvoke: async () => {
        throw new Error("LLM should not be called when zero relevant chunks exist");
      },
    });

    expect(resp.hasSufficientContext).toBe(false);
    expect(resp.retrievedChunks).toBe(0);
    expect(resp.sources).toEqual([]);
    expect(resp.answer.toLowerCase()).toContain("do not contain sufficient information");
  });

  it("4. Indexes multiple documents (PDF + DOCX) and omits fabricated page numbers for DOCX", async () => {
    const store = createMemoryDocumentStore();
    const qdrant = createMemoryQdrantService();
    const embedder = createFakeEmbeddingService();

    await ingestSingleDocument({
      userId: "user_a",
      fileMeta: {
        id: "proposal_a",
        name: "Proposal Alpha.pdf",
        mimeType: "application/pdf",
        modifiedTime: "2026-12-01T10:00:00.000Z",
        webViewLink: "https://drive.google.com/file/d/proposal_a/view",
      },
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => ({
        pages: [{ pageNumber: 2, text: "Proposal alpha budget is 50000 using redis and mongodb." }],
        fullText: "Proposal alpha budget is 50000 using redis and mongodb.",
        pageCount: 2,
      }),
    });

    await ingestSingleDocument({
      userId: "user_a",
      fileMeta: {
        id: "proposal_b",
        name: "Proposal Beta.docx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        modifiedTime: "2026-12-02T10:00:00.000Z",
        webViewLink: "https://drive.google.com/file/d/proposal_b/view",
      },
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => ({
        pages: [{ pageNumber: null, text: "Proposal beta budget is 75000 using qdrant and langgraph." }],
        fullText: "Proposal beta budget is 75000 using qdrant and langgraph.",
        pageCount: null,
      }),
    });

    const resp = await answerWithKnowledgeBase({
      userId: "user_a",
      query: "Compare the budget in proposal alpha and proposal beta",
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      llmInvoke: async () => ({
        content: "Alpha budget is 50000 [Source 1]; Beta budget is 75000 [Source 2].",
      }),
    });

    expect(resp.sources.length).toBe(2);
    const pdfSrc = resp.sources.find((s) => s.documentName === "Proposal Alpha.pdf");
    const docxSrc = resp.sources.find((s) => s.documentName === "Proposal Beta.docx");
    expect(pdfSrc.pageNumber).toBe(2);
    expect(docxSrc.pageNumber).toBeNull();
  });

  it("5. Skips unchanged documents and replaces old vectors when modified", async () => {
    const store = createMemoryDocumentStore();
    const qdrant = createMemoryQdrantService();
    const embedder = createFakeEmbeddingService();

    const baseMeta = {
      id: "doc_mod_1",
      name: "Project Notes.txt",
      mimeType: "text/plain",
      modifiedTime: "2026-12-01T10:00:00.000Z",
    };

    const first = await ingestSingleDocument({
      userId: "user_a",
      fileMeta: baseMeta,
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => ({
        pages: [{ pageNumber: null, text: "Version 1 budget is 10000." }],
        fullText: "Version 1 budget is 10000.",
        pageCount: null,
      }),
    });
    expect(first.status).toBe("indexed");

    // Unchanged timestamp -> skipped
    const skipped = await ingestSingleDocument({
      userId: "user_a",
      fileMeta: baseMeta,
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => {
        throw new Error("Should skip unchanged document without downloading");
      },
    });
    expect(skipped.status).toBe("skipped_unchanged");

    // Updated timestamp & text -> re-indexed & old vector replaced
    const reindexed = await ingestSingleDocument({
      userId: "user_a",
      fileMeta: { ...baseMeta, modifiedTime: "2026-12-05T10:00:00.000Z" },
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => ({
        pages: [{ pageNumber: null, text: "Version 2 budget is 99000 with redis caching." }],
        fullText: "Version 2 budget is 99000 with redis caching.",
        pageCount: null,
      }),
    });
    expect(reindexed.status).toBe("indexed");
    expect(qdrant.countPoints()).toBe(1);

    const hits = await qdrant.searchSimilar({
      userId: "user_a",
      queryVector: fakeEmbedText("budget redis"),
      topK: 5,
      scoreThreshold: 0.1,
      embeddingModel: "test-embed-v1",
    });
    expect(hits[0].text).toContain("99000");
    expect(hits[0].text).not.toContain("10000");
  });

  it("6. Deletes an indexed document and purges all its vectors from Qdrant", async () => {
    const store = createMemoryDocumentStore();
    const qdrant = createMemoryQdrantService();
    const embedder = createFakeEmbeddingService();

    const idx = await ingestSingleDocument({
      userId: "user_a",
      fileMeta: {
        id: "drive_del_1",
        name: "Temp Report.txt",
        mimeType: "text/plain",
        modifiedTime: "2026-12-01T10:00:00.000Z",
      },
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => ({
        pages: [{ pageNumber: null, text: "Temporary invoice data." }],
        fullText: "Temporary invoice data.",
        pageCount: null,
      }),
    });

    expect(qdrant.countPoints()).toBe(1);
    const removed = await deleteIndexedDocument({
      userId: "user_a",
      documentId: idx.documentId,
      documentStore: store,
      qdrantService: qdrant,
    });
    expect(removed).not.toBeNull();
    expect(qdrant.countPoints()).toBe(0);
    expect(store.all()).toHaveLength(0);
  });

  it("7. Enforces strict cross-user tenant isolation on retrieval and deletion", async () => {
    const store = createMemoryDocumentStore();
    const qdrant = createMemoryQdrantService();
    const embedder = createFakeEmbeddingService();

    const idx = await ingestSingleDocument({
      userId: "user_owner",
      fileMeta: {
        id: "secret_drive_doc",
        name: "Confidential Budget.pdf",
        mimeType: "application/pdf",
        modifiedTime: "2026-12-01T10:00:00.000Z",
      },
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => ({
        pages: [{ pageNumber: 1, text: "Secret automateai budget 500000." }],
        fullText: "Secret automateai budget 500000.",
        pageCount: 1,
      }),
    });

    // User B searches with identical query -> zero results!
    const intruderSearch = await answerWithKnowledgeBase({
      userId: "user_intruder",
      query: "Secret automateai budget",
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      llmInvoke: async () => {
        throw new Error("Should never invoke LLM with another user's vectors");
      },
    });
    expect(intruderSearch.retrievedChunks).toBe(0);
    expect(intruderSearch.sources).toEqual([]);

    // User B attempts to delete User A's document -> rejected (null) & intact!
    const intruderDel = await deleteIndexedDocument({
      userId: "user_intruder",
      documentId: idx.documentId,
      documentStore: store,
      qdrantService: qdrant,
    });
    expect(intruderDel).toBeNull();
    expect(qdrant.countPoints()).toBe(1);
    expect(store.all()).toHaveLength(1);
  });

  it("8. Handles embedding API failures cleanly with retry policy & failed status", async () => {
    const store = createMemoryDocumentStore();
    const qdrant = createMemoryQdrantService();
    const failingEmbedder = createFakeEmbeddingService(async () => {
      throw new Error("Embedding quota exceeded (429)");
    });

    await expect(
      ingestSingleDocument({
        userId: "user_a",
        fileMeta: {
          id: "fail_doc",
          name: "Large Spec.pdf",
          mimeType: "application/pdf",
          modifiedTime: "2026-12-01T10:00:00.000Z",
        },
        documentStore: store,
        embeddingService: failingEmbedder,
        qdrantService: qdrant,
        configProvider: testConfig,
        parserFn: async () => ({
          pages: [{ pageNumber: 1, text: "Valid text before embedding fails." }],
          fullText: "Valid text before embedding fails.",
          pageCount: 1,
        }),
      })
    ).rejects.toThrow("429");

    const saved = store.all()[0];
    expect(saved.status).toBe("failed");
    expect(saved.errorMessage).toContain("429");
    expect(qdrant.countPoints()).toBe(0);

    // Also verify real embeddingService retries transient 429 once and succeeds
    let calls = 0;
    const svc = createEmbeddingService({
      configProvider: () => ({
        embeddingApiKey: "fake-key-for-test",
        embeddingModel: "gemini-embedding-001",
        embeddingDimension: 3,
        embeddingBatchSize: 10,
      }),
      fetchFn: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            ok: false,
            status: 429,
            text: async () => "rate limited",
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ embeddings: [{ values: [0.1, 0.2, 0.3] }] }),
        };
      },
    });
    const vectors = await svc.embedDocuments(["hello world"]);
    expect(calls).toBe(2);
    expect(vectors).toEqual([[0.1, 0.2, 0.3]]);
  });

  it("9. Cleans up stale documents and vectors when Drive access is revoked (403) or deleted (404)", async () => {
    const store = createMemoryDocumentStore();
    const qdrant = createMemoryQdrantService();
    const embedder = createFakeEmbeddingService();

    await ingestSingleDocument({
      userId: "user_a",
      fileMeta: {
        id: "revoked_file_id",
        name: "Revoked Doc.pdf",
        mimeType: "application/pdf",
        modifiedTime: "2026-12-01T10:00:00.000Z",
      },
      documentStore: store,
      embeddingService: embedder,
      qdrantService: qdrant,
      configProvider: testConfig,
      parserFn: async () => ({
        pages: [{ pageNumber: 1, text: "Document that will later be revoked." }],
        fullText: "Document that will later be revoked.",
        pageCount: 1,
      }),
    });

    expect(qdrant.countPoints()).toBe(1);

    // Mock Google Drive returning 403 Forbidden via oauthClient.request
    const fakeOAuthClient = {
      request: async () => {
        const err = new Error("Insufficient permissions for file");
        err.status = 403;
        throw err;
      },
    };

    const summary = await syncIndexedDocuments({
      userId: "user_a",
      documentStore: store,
      qdrantService: qdrant,
      embeddingService: embedder,
      googleClientProvider: async () => ({ oauthClient: fakeOAuthClient }),
    });

    expect(summary.checked).toBe(1);
    expect(summary.removed).toBe(1);
    expect(store.all()).toHaveLength(0);
    expect(qdrant.countPoints()).toBe(0);
  });

  it("10. Preserves backward compatibility with existing tools, HITL approvals & untrusted source inspection", () => {
    // Existing tool IDs & HITL approval list stay intact
    expect(TOOL_IDS.GMAIL_SEND).toBe("gmail.send");
    expect(TOOL_IDS.CALENDAR_CREATE).toBe("calendar.create");
    expect(TOOL_IDS.INSTAGRAM_PUBLISH).toBe("instagram.publish");
    expect(TOOL_IDS.DRIVE_READ).toBe("drive.read");
    expect(TOOL_IDS.DRIVE_RAG).toBe("drive.rag");
    expect(APPROVAL_TOOL_NAMES.has("send_email")).toBe(true);
    expect(APPROVAL_TOOL_NAMES.has("publish_instagram_image")).toBe(true);

    // Deterministic approval inspector captures search_drive_knowledge as untrusted file source
    const turnMessages = [
      { _getType: () => "human", content: "Summarize my report and email it" },
      {
        _getType: () => "tool",
        name: "search_drive_knowledge",
        content: JSON.stringify({
          success: true,
          sources: [
            {
              documentName: "Q4 Report.pdf",
              pageNumber: 3,
              sourceUrl: "https://drive.google.com/file/d/q4/view",
            },
          ],
        }),
      },
    ];

    const sources = extractTurnSources(turnMessages);
    expect(sources).toHaveLength(1);
    expect(sources[0].label).toBe("Q4 Report.pdf");
    expect(sources[0].detail).toBe("Page 3");
    expect(sources[0].url).toContain("drive.google.com");

    const untrusted = detectUntrustedContentInTurn(turnMessages);
    expect(untrusted.untrusted).toBe(true);
    expect(untrusted.sourceTypes).toContain("file");

    // Text splitter sanity check
    const chunks = chunkDocumentPages({
      pages: [{ pageNumber: 1, text: "A ".repeat(200) }],
      metadata: {
        userId: "u1",
        documentId: "d1",
        documentName: "Long.pdf",
        mimeType: "application/pdf",
      },
      chunkSize: 150,
      chunkOverlap: 30,
    });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].metadata.pageNumber).toBe(1);
  });

  it("11. Defaults to MongoDB vector store with zero QDRANT_URL requirement", () => {
    const prevUrl = process.env.QDRANT_URL;
    const prevStore = process.env.VECTOR_STORE;
    const prevKey = process.env.GEMINI_API_KEY;
    try {
      delete process.env.QDRANT_URL;
      delete process.env.VECTOR_STORE;
      process.env.GEMINI_API_KEY = "test-gemini-key";

      expect(getVectorStoreProvider()).toBe("mongodb");
      expect(isRagConfigured()).toBe(true);
      expect(getRagMissingEnvVars()).toEqual([]);

      // Explicit Qdrant without URL reports QDRANT_URL missing
      process.env.VECTOR_STORE = "qdrant";
      expect(getVectorStoreProvider()).toBe("qdrant");
      expect(isRagConfigured()).toBe(false);
      expect(getRagMissingEnvVars()).toEqual(["QDRANT_URL"]);
    } finally {
      if (prevUrl === undefined) delete process.env.QDRANT_URL;
      else process.env.QDRANT_URL = prevUrl;
      if (prevStore === undefined) delete process.env.VECTOR_STORE;
      else process.env.VECTOR_STORE = prevStore;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it("12. MongoDB vector store supports upsert, cosine ranking, tenant isolation & delete", async () => {
    const rows = new Map();
    let seq = 1;
    const fakeChunkModel = {
      async bulkWrite(ops) {
        for (const op of ops) {
          const { userId, documentId, chunkIndex } = op.updateOne.filter;
          const key = `${userId}:${documentId}:${chunkIndex}`;
          const existing = rows.get(key) || { _id: `chunk_${seq++}` };
          rows.set(key, {
            ...existing,
            userId,
            documentId,
            chunkIndex,
            ...op.updateOne.update.$set,
          });
        }
      },
      async deleteMany({ userId, documentId }) {
        for (const [key, row] of rows.entries()) {
          if (
            String(row.userId) === String(userId) &&
            String(row.documentId) === String(documentId)
          ) {
            rows.delete(key);
          }
        }
      },
      find(filter) {
        const matched = [...rows.values()].filter((row) => {
          if (String(row.userId) !== String(filter.userId)) return false;
          if (filter.embeddingModel && row.embeddingModel !== filter.embeddingModel) {
            return false;
          }
          if (
            filter.documentId?.$in &&
            !filter.documentId.$in.map(String).includes(String(row.documentId))
          ) {
            return false;
          }
          return true;
        });
        return {
          select() {
            return {
              lean: async () => structuredClone(matched),
            };
          },
        };
      },
    };

    const mongoStore = createMongoVectorService({ chunkModel: fakeChunkModel });

    await mongoStore.upsertChunks({
      userId: "user_a",
      documentId: "doc_1",
      embeddingModel: "gemini-embedding-001",
      chunks: [
        {
          text: "MongoDB stores vectors without Qdrant.",
          metadata: {
            documentName: "Guide.pdf",
            mimeType: "application/pdf",
            pageNumber: 3,
            chunkIndex: 0,
            sourceUrl: "https://drive.google.com/file/d/1/view",
          },
        },
        {
          text: "Unrelated cookie recipe.",
          metadata: {
            documentName: "Guide.pdf",
            mimeType: "application/pdf",
            pageNumber: 7,
            chunkIndex: 1,
          },
        },
      ],
      vectors: [
        [1, 0, 0],
        [0, 1, 0],
      ],
    });

    // User A retrieves top matching chunk with accurate page number
    const hitsA = await mongoStore.searchSimilar({
      userId: "user_a",
      queryVector: [0.95, 0.05, 0],
      topK: 1,
      scoreThreshold: 0.5,
      embeddingModel: "gemini-embedding-001",
    });
    expect(hitsA).toHaveLength(1);
    expect(hitsA[0].text).toContain("MongoDB");
    expect(hitsA[0].metadata.pageNumber).toBe(3);

    // User B gets zero results (strict tenant isolation)
    const hitsB = await mongoStore.searchSimilar({
      userId: "user_b",
      queryVector: [1, 0, 0],
      topK: 5,
      scoreThreshold: 0.1,
      embeddingModel: "gemini-embedding-001",
    });
    expect(hitsB).toEqual([]);

    // User B deleting User A's doc does nothing
    await mongoStore.deleteByDocument({ userId: "user_b", documentId: "doc_1" });
    expect(rows.size).toBe(2);

    // User A deleting purges all chunks
    await mongoStore.deleteByDocument({ userId: "user_a", documentId: "doc_1" });
    expect(rows.size).toBe(0);
  });

  it("13. Caches query embeddings and MongoDB user vectors (invalidated on writes)", async () => {
    // Query embedding LRU cache skips duplicate Gemini calls
    let embedCalls = 0;
    const cachedEmbedder = createEmbeddingService({
      configProvider: () => ({
        embeddingApiKey: "fake-key",
        embeddingModel: "gemini-embedding-001",
        embeddingDimension: 2,
        embeddingBatchSize: 10,
      }),
      fetchFn: async () => {
        embedCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ embeddings: [{ values: [0.6, 0.8] }] }),
        };
      },
    });

    const v1 = await cachedEmbedder.embedQuery("Summarize report");
    const v2 = await cachedEmbedder.embedQuery("  summarize report  ");
    expect(embedCalls).toBe(1);
    expect(v1).toEqual(v2);

    // MongoDB vector cache avoids repeated DB reads until upsert/delete invalidates it
    let dbReads = 0;
    const storeRows = [];
    const fakeModel = {
      async bulkWrite(ops) {
        for (const op of ops) {
          storeRows.push({
            _id: "c1",
            userId: op.updateOne.filter.userId,
            documentId: op.updateOne.filter.documentId,
            chunkIndex: op.updateOne.filter.chunkIndex,
            ...op.updateOne.update.$set,
          });
        }
      },
      async deleteMany() {
        storeRows.length = 0;
      },
      find() {
        dbReads += 1;
        return {
          select: () => ({
            lean: async () => structuredClone(storeRows),
          }),
        };
      },
    };

    const cachedMongo = createMongoVectorService({ chunkModel: fakeModel });
    await cachedMongo.upsertChunks({
      userId: "u1",
      documentId: "d1",
      embeddingModel: "gemini-embedding-001",
      chunks: [{ text: "Cached doc", metadata: { documentName: "A.pdf", chunkIndex: 0 } }],
      vectors: [[1, 0]],
    });

    await cachedMongo.searchSimilar({
      userId: "u1",
      queryVector: [1, 0],
      embeddingModel: "gemini-embedding-001",
      scoreThreshold: 0.5,
    });
    await cachedMongo.searchSimilar({
      userId: "u1",
      queryVector: [1, 0],
      embeddingModel: "gemini-embedding-001",
      scoreThreshold: 0.5,
    });
    expect(dbReads).toBe(1);

    await cachedMongo.deleteByDocument({ userId: "u1", documentId: "d1" });
    await cachedMongo.searchSimilar({
      userId: "u1",
      queryVector: [1, 0],
      embeddingModel: "gemini-embedding-001",
      scoreThreshold: 0.5,
    });
    expect(dbReads).toBe(2);
  });
});
