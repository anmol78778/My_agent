import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio,StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

 const server = new McpServer({
    name: "weather",
    version: "1.0.0",
  });

  const main=async ()=>{
    const transport=new StdioServerTransport()
    await server.connect(transport)
    console.log("mcp server started successfully")
  }


  main().catch((error)=>{
    console.error("Error starting MCP server:", error);
    process.exit(1);
  })