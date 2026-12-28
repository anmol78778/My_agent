import { ChatGroq } from "@langchain/groq";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { getExecutionContext } from "../services/selfHealing/executionContext.js";

dotenv.config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
  quiet: true,
});

// Ordered list of Groq models: primary from env, then higher-TPM/separate-bucket fallbacks on 429
export const getGroqModelList = () => {
  const primary = (process.env.GROQ_MODEL || "openai/gpt-oss-120b").trim();
  const candidates = [
    primary,
    "openai/gpt-oss-20b",
  ];
  return [...new Set(candidates)];
};

const modelClients = new Map();

export const getGroqClient = (modelName) => {
  if (!modelClients.has(modelName)) {
    modelClients.set(
      modelName,
      new ChatGroq({
        model: modelName,
        apiKey: process.env.GROQ_API_KEY,
        temperature: 0,
        maxRetries: 1,
      })
    );
  }
  return modelClients.get(modelName);
};

export const isRateLimitError = (error) => {
  const status = error?.status || error?.response?.status;
  const msg = String(error?.message || "");
  return (
    status === 429 ||
    msg.includes("429") ||
    msg.includes("rate_limit_exceeded") ||
    /rate limit reached/i.test(msg)
  );
};

// Invoke primary model and seamlessly fall back to the next Groq model bucket on 429
export const invokeWithFallback = async (
  messages,
  { tools = null, onFallback = null, onModelSelected = null } = {}
) => {
  const models = getGroqModelList();
  const ctx = getExecutionContext();
  const fallbackCb = onFallback || ctx?.onFallback;
  const modelCb = onModelSelected || ctx?.onModelSelected;
  let lastError;

  for (let i = 0; i < models.length; i += 1) {
    const modelName = models[i];
    try {
      const baseClient = getGroqClient(modelName);
      const runnable =
        Array.isArray(tools) && tools.length > 0
          ? baseClient.bindTools(tools)
          : baseClient;
      modelCb?.(modelName);
      return await runnable.invoke(messages);
    } catch (error) {
      lastError = error;
      if (isRateLimitError(error)) {
        const nextModel = models[i + 1];
        console.warn(
          `[Groq] Rate limit (429) on ${modelName}, trying fallback model...`
        );
        if (nextModel && typeof fallbackCb === "function") {
          try {
            fallbackCb({ from: modelName, to: nextModel });
          } catch {
            // Never let telemetry callback interrupt fallback
          }
        }
        continue;
      }
      throw error;
    }
  }

  throw lastError;
};

export const formatChatError = (error) => {
  if (isRateLimitError(error)) {
    const retryMatch = String(error?.message || "").match(
      /try again in ([0-9.]+s)/i
    );
    const waitHint = retryMatch ? ` in ~${retryMatch[1]}` : " in a few seconds";
    return {
      status: 429,
      message: `AI rate limit reached across available models. Please retry${waitHint}.`,
    };
  }
  return {
    status: 500,
    message: error?.message || "Something went wrong. Please try again.",
  };
};
