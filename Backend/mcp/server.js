
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import dotenv from "dotenv";
import { z } from "zod";
import { TavilySearch } from "@langchain/tavily";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Resolve Backend/.env
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({
    path: path.resolve(__dirname, "../.env")
});

// Check API key
if (!process.env.TAVILY_API_KEY) {
    throw new Error("TAVILY_API_KEY is missing from Backend/.env");
}

const server = new McpServer({
    name: "weather",
    version: "1.0.0",
});

const tavilySearch = new TavilySearch({
    apiKey: process.env.TAVILY_API_KEY,
    maxResults: 3,
    topic: "general"
});

server.registerTool(
    "web_search",
    {
        description: "Search the web for current information, tutorials, and news",
        inputSchema: z.object({
            query: z.string()
        }),
    },
    async ({ query }) => {
        try {
            const result = await tavilySearch.invoke({ query });

            return {
                content: [
                    {
                        type: "text",
                        text:JSON.stringify(result),
                        // text: typeof result === "string"
                        //     ? result
                        //     : JSON.stringify(result),
                    },
                ]
            };

        } catch (error) {
            console.error("Tavily search error:", error);

            return {
                content: [
                    {
                        type: "text",
                        text: "Web search failed",
                    },
                ]
            };
        }
    }
);

const main = async () => {
    const transport = new StdioServerTransport();

    await server.connect(transport);

    console.error("MCP server started successfully");
};

main().catch((error) => {
    console.error("Error starting MCP server:", error);
    process.exit(1);
});




// import { McpServer } from "@modelcontextprotocol/server";
// import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
// import dotenv from "dotenv";
// import { z } from "zod";
// import { TavilySearch } from "@langchain/tavily";
// dotenv.config()

// const server = new McpServer({
//     name: "weather",
//     version: "1.0.0",
// });


// const tavilySearch = new TavilySearch({
//     apiKey: process.env.TAVILY_API_KEY,
//     maxResults: 3,
//     topic: "general"
// })

// server.registerTool(
//     "web_search",
//     {
//         description: "search the web for current information,tutorials, and news",
//         inputSchema: z.object({
//             query: z.string()
//         }),
//     },
//     async ({ query }) => {
//         try {
//             const result = await tavilySearch.invoke({ query })
//             return {
//                 content: [
//                     {
//                         type: "text",
//                         text: result,
//                     },
//                 ]
//             };
//         } catch (error) {
//             console.log(error)
//             return {
//           content: [
//             {
//               type: "text",
//               text: "web search failed",
//             },
//           ]
//         };
//         }
//     }
// )


// const main = async () => {
//     const transport = new StdioServerTransport()
//     await server.connect(transport)
//     console.log("mcp server started successfully")
// }


// main().catch((error) => {
//     console.error("Error starting MCP server:", error);
//     process.exit(1);
// })