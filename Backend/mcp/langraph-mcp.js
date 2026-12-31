import { MCPAdapter } from "@langchain/mcp-adapters";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverPath = path.join(__dirname, "server.js");

let adapterInstance = null;
let cachedToolsPromise = null;

// Explicitly forward required runtime env vars to the stdio MCP child process.
// @modelcontextprotocol/sdk strips process.env by default, which breaks cloud deploys
// (Render/Railway) where secrets live in environment variables instead of a .env file.
const getMcpChildEnv = () => {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") {
      env[key] = value;
    }
  }
  return env;
};

const getAdapter = () => {
  if (!adapterInstance) {
    adapterInstance = new MCPAdapter({
      servers: {
        automate: {
          transport: "stdio",
          command: process.execPath,
          args: [serverPath],
          env: getMcpChildEnv(),
        },
      },
    });
  }
  return adapterInstance;
};

export const getMcpTools = async ({ forceRefresh = false } = {}) => {
  if (cachedToolsPromise && !forceRefresh) {
    return cachedToolsPromise;
  }

  cachedToolsPromise = getAdapter()
    .listTools()
    .catch((error) => {
      // Reset cache so subsequent requests can retry cleanly
      cachedToolsPromise = null;
      adapterInstance = null;
      throw error;
    });

  return cachedToolsPromise;
};
