
async function agnes(path, body) {
  const maxAttempts = 6;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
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

    if (response.ok) {
      return response.json();
    }

    const errorText = await response.text();
    const retryable = [408, 429, 500, 502, 503, 504, 520, 522, 524];

    if (!retryable.includes(response.status) ||
        attempt === maxAttempts - 1) {
      throw new Error(
        `Agnes API error ${response.status}: ${errorText}`
      );
    }

    const wait = 2000 * Math.pow(2, attempt);
    await new Promise(resolve => setTimeout(resolve, wait));
  }
}

const app = express();
app.use(express.json({ limit: "1mb" }));

function authorized(header) {
  const a = Buffer.from(header || "");
  const b = Buffer.from("Bearer " + token);
  return a.length === b.length && timingSafeEqual(a, b);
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
    throw new Error("Agnes API error: " + response.status);
  }
  return response.json();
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
      prompt, size, ratio, n: 1,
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
      prompt, seconds, aspect_ratio,
      size: "720P", n: 1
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

app.get("/", (_, res) => res.send("Agnes MCP server"));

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
  } catch {
    if (!res.headersSent) res.status(500).end();
  }
});

app.listen(process.env.PORT || 3000, "0.0.0.0");