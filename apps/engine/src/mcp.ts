import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  diffScans,
  getScanRaw,
  listFlaggedSites,
  listScans
} from "./db.js";
import { runScan } from "./scanner.js";

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: "cookie-audit",
    version: "0.1.0"
  });

  server.tool(
    "scan_url",
    "Scan a website, auto-reject its cookie banner, reload, and return pre-consent vs post-reject trackers and storage diffs.",
    {
      url: z.string().url(),
      useGpc: z.boolean().optional().default(true),
      proxyUrl: z.string().url().optional(),
      waitMs: z.number().int().min(1000).max(15000).optional().default(3500)
    },
    async ({ url, useGpc, proxyUrl, waitMs }) => {
      const result = await runScan({ url, useGpc, proxyUrl, waitMs });
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
      };
    }
  );

  server.tool(
    "get_scan_history",
    "Return logged scan occurrences, optionally filtered by URL substring.",
    {
      url: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional().default(20)
    },
    async ({ url, limit }) => {
      const rows = listScans(url, limit);
      return {
        content: [{ type: "text", text: JSON.stringify(rows, null, 2) }]
      };
    }
  );

  server.tool(
    "diff_scans",
    "Compare two logged scans to show newly persistent, resolved, and still-persistent trackers.",
    {
      scanIdA: z.string(),
      scanIdB: z.string()
    },
    async ({ scanIdA, scanIdB }) => {
      const diff = diffScans(scanIdA, scanIdB);
      if (!diff) {
        return {
          isError: true,
          content: [{ type: "text", text: "One or both scan IDs were not found." }]
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(diff, null, 2) }]
      };
    }
  );

  server.tool(
    "list_flagged_sites",
    "List sites where a confirmed Reject All click still reloaded known trackers.",
    {
      minPostRejectCount: z.number().int().min(1).optional().default(1),
      limit: z.number().int().min(1).max(100).optional().default(20)
    },
    async ({ minPostRejectCount, limit }) => {
      const rows = listFlaggedSites(minPostRejectCount, limit);
      return {
        content: [{ type: "text", text: JSON.stringify(rows, null, 2) }]
      };
    }
  );

  server.tool(
    "get_scan_raw",
    "Fetch raw network request and storage records for a single scan ID.",
    {
      scanId: z.string(),
      limit: z.number().int().min(1).max(500).optional().default(200)
    },
    async ({ scanId, limit }) => {
      const raw = getScanRaw(scanId, limit);
      return {
        content: [{ type: "text", text: JSON.stringify(raw, null, 2) }]
      };
    }
  );

  return server;
}
