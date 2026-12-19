import cors from "cors";
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ScanOptionsSchema } from "@cookie-audit/shared";
import {
  diffScans,
  getScanRaw,
  getScanSummary,
  listFlaggedSites,
  listScans
} from "./db.js";
import { createMcpServer } from "./mcp.js";
import { runScan } from "./scanner.js";

const app = express();
app.use(cors({ origin: process.env.CORS_ORIGIN ?? "*" }));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "cookie-audit-engine" });
});

app.post("/api/scans", async (req, res) => {
  const parsed = ScanOptionsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  try {
    const result = await runScan(parsed.data);
    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Scan failed"
    });
  }
});

app.get("/api/scans", (req, res) => {
  const url = typeof req.query.url === "string" ? req.query.url : undefined;
  const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
  res.json(listScans(url, Number.isFinite(limit) ? limit : 50));
});

app.get("/api/scans/:id", (req, res) => {
  const summary = getScanSummary(req.params.id);
  if (!summary) {
    res.status(404).json({ error: "Scan not found" });
    return;
  }
  if (req.query.raw === "1") {
    res.json({ summary, raw: getScanRaw(req.params.id) });
    return;
  }
  res.json(summary);
});

app.get("/api/flagged", (req, res) => {
  const minCount = typeof req.query.min === "string" ? Number(req.query.min) : 1;
  res.json(listFlaggedSites(Number.isFinite(minCount) ? minCount : 1));
});

app.get("/api/diff", (req, res) => {
  const a = typeof req.query.a === "string" ? req.query.a : "";
  const b = typeof req.query.b === "string" ? req.query.b : "";
  if (!a || !b) {
    res.status(400).json({ error: "Provide query parameters a and b" });
    return;
  }
  const diff = diffScans(a, b);
  if (!diff) {
    res.status(404).json({ error: "One or both scan IDs not found" });
    return;
  }
  res.json(diff);
});

// Stateless Streamable HTTP MCP endpoint for remote LLM agents
app.post("/mcp", async (req, res) => {
  try {
    const server = createMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });
    res.on("close", () => {
      transport.close().catch(() => null);
      server.close().catch(() => null);
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "MCP transport error"
    });
  }
});

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => {
  console.log(`cookie-audit engine listening on :${port} (REST + /mcp)`);
});
