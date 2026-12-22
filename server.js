
import express from "express";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const key = process.env.AGNES_API_KEY;
const token = process.env.MCP_ACCESS_TOKEN;

if (!key || !token) {
  throw new Error("Set AGNES_API_KEY and MCP_ACCESS_TOKEN.");
}

async function agnes(path, body) {
  const response = await fetch(
    "https://apihub.agnes-ai.com" + path,
    {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json"
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(90000)
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Agnes API error ${response.status}: ${errorText}`
    );
  }

  return response.json();
}

const app = express();
app.use(express.json({ limit: "1mb" }));

function authorized(header) {
  const a = Buffer.from(header || "");
  const b = Buffer.from("Bearer " + token);

  return a.length === b.length && timingSafeEqual(a, b);
}

function result(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data) }]
  };
}

function createServer() {
  const server = new McpServer({
    name: "agnes-ai",
    version: "1.0.0"
  });

  server.tool("generate_image", "Generate an image", {
    prompt: z.string().min(1),
    size: z.enum(["1K", "2K", "3K", "4K"]).default("1K"),
    ratio: z.enum(["1:1", "16:9", "9:16", "4:3", "3:4"]).default("16:9")
  }, async ({ prompt, size, ratio }) => {
    return result(await agnes("/v1/images/generations", {
      model: "agnes-image-2.5-flash",
      prompt,
      size,
      ratio,
      n: 1,
      response_format: "url"
    }));
  });

  server.tool("generate_video", "Start a video generation job", {
    prompt: z.string().min(1),
    seconds: z.enum(["4", "5", "6", "7", "8", "9", "10", "11", "12"]).default("5"),
    aspect_ratio: z.enum(["16:9", "9:16", "1:1"]).default("16:9")
  }, async ({ prompt, seconds, aspect_ratio }) => {
    return result(await agnes("/v1/videos", {
      model: "agnes-video-2.5-flash",
      mode: "text",
      prompt,
      seconds,
      aspect_ratio,
      size: "720P",
      n: 1
    }));
  });

  server.tool("check_video", "Check video generation status", {
    video_id: z.string().min(1)
  }, async ({ video_id }) => {
    const query = new URLSearchParams({
      video_id,
      model_name: "agnes-video-2.5-flash"
    });

    return result(await agnes("/agnesapi?" + query));
  });

  return server;
}

app.get("/", (_, res) => {
  res.send("Agnes MCP server");
});

app.post("/mcp", async (req, res) => {
  if (!authorized(req.get("authorization"))) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const server = createServer();

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });

  res.on("close", () => {
    transport.close();
    server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP request error:", error);

    if (!res.headersSent) {
      res.status(500).end();
    }
  }
});

app.listen(process.env.PORT || 3000, "0.0.0.0");
