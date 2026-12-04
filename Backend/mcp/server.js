import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import dotenv from "dotenv";
import { z } from "zod";
import { TavilySearch } from "@langchain/tavily";
dotenv.config()

const server = new McpServer({
    name: "weather",
    version: "1.0.0",
});


const tavilySearch = new TavilySearch({
    maxResults: 3,
    topic: "general"
})

server.registerTool(
    "web_search",
    {
        description: "search the web for current information,tutorials, and news",
        inputSchema: z.object({
            query: z.string()
        }),
    },
    async ({ query }) => {
        try {
            const result = await tavilySearch.invoke({ query })
            return {
                content: [
                    {
                        type: "text",
                        text: result,
                    },
                ]
            };
        } catch (error) {
            console.log(error)
            return {
          content: [
            {
              type: "text",
              text: "web search failed",
            },
          ]
        };
        }
    }
)


const main = async () => {
    const transport = new StdioServerTransport()
    await server.connect(transport)
    console.log("mcp server started successfully")
}


main().catch((error) => {
    console.error("Error starting MCP server:", error);
    process.exit(1);
})