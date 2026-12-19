import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type {
  RawRequestRecord,
  ScanDiff,
  ScanSummary,
  StorageItem
} from "@cookie-audit/shared";

const dbPath = process.env.DB_PATH ?? path.resolve("data/cookie-audit.db");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS scans (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    final_url TEXT NOT NULL,
    created_at TEXT NOT NULL,
    cmp_detected TEXT,
    reject_status TEXT NOT NULL,
    reject_label TEXT,
    used_gpc INTEGER NOT NULL,
    proxy_region TEXT,
    pre_consent_request_count INTEGER NOT NULL,
    post_reload_request_count INTEGER NOT NULL,
    post_reject_tracker_count INTEGER NOT NULL,
    summary_json TEXT NOT NULL,
    error_message TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_scans_url ON scans(url);
  CREATE INDEX IF NOT EXISTS idx_scans_created_at ON scans(created_at DESC);

  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id TEXT NOT NULL,
    phase TEXT NOT NULL,
    url TEXT NOT NULL,
    domain TEXT NOT NULL,
    method TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    is_third_party INTEGER NOT NULL,
    tracker_vendor TEXT,
    tracker_category TEXT,
    FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_requests_scan_id ON requests(scan_id);

  CREATE TABLE IF NOT EXISTS storage_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id TEXT NOT NULL,
    phase TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    domain TEXT NOT NULL,
    value_preview TEXT NOT NULL,
    FOREIGN KEY (scan_id) REFERENCES scans(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_storage_scan_id ON storage_items(scan_id);
`);

export function saveScan(
  summary: ScanSummary,
  requests: RawRequestRecord[],
  storage: StorageItem[]
): void {
  const insertScan = db.prepare(`
    INSERT INTO scans (
      id, url, final_url, created_at, cmp_detected, reject_status, reject_label,
      used_gpc, proxy_region, pre_consent_request_count, post_reload_request_count,
      post_reject_tracker_count, summary_json, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertRequest = db.prepare(`
    INSERT INTO requests (
      scan_id, phase, url, domain, method, resource_type, is_third_party,
      tracker_vendor, tracker_category
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertStorage = db.prepare(`
    INSERT INTO storage_items (
      scan_id, phase, kind, name, domain, value_preview
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    insertScan.run(
      summary.id,
      summary.url,
      summary.finalUrl,
      summary.createdAt,
      summary.cmpDetected,
      summary.rejectStatus,
      summary.rejectLabel,
      summary.usedGpc ? 1 : 0,
      summary.proxyRegion,
      summary.preConsentRequestCount,
      summary.postReloadRequestCount,
      summary.postRejectTrackers.length,
      JSON.stringify(summary),
      summary.errorMessage
    );

    for (const r of requests) {
      insertRequest.run(
        summary.id,
        r.phase,
        r.url,
        r.domain,
        r.method,
        r.resourceType,
        r.isThirdParty ? 1 : 0,
        r.trackerVendor,
        r.trackerCategory
      );
    }

    for (const s of storage) {
      insertStorage.run(
        summary.id,
        s.phase,
        s.kind,
        s.name,
        s.domain,
        s.valuePreview
      );
    }
  });

  tx();
}

export function listScans(urlFilter?: string, limit = 50): ScanSummary[] {
  const safeLimit = Math.max(1, Math.min(limit, 200));
  if (urlFilter) {
    const rows = db
      .prepare("SELECT summary_json FROM scans WHERE url LIKE ? ORDER BY created_at DESC LIMIT ?")
      .all(`%${urlFilter}%`, safeLimit) as Array<{ summary_json: string }>;
    return rows.map((r) => JSON.parse(r.summary_json) as ScanSummary);
  }
  const rows = db
    .prepare("SELECT summary_json FROM scans ORDER BY created_at DESC LIMIT ?")
    .all(safeLimit) as Array<{ summary_json: string }>;
  return rows.map((r) => JSON.parse(r.summary_json) as ScanSummary);
}

export function getScanSummary(id: string): ScanSummary | null {
  const row = db
    .prepare("SELECT summary_json FROM scans WHERE id = ?")
    .get(id) as { summary_json: string } | undefined;
  return row ? (JSON.parse(row.summary_json) as ScanSummary) : null;
}

export function getScanRaw(id: string, limit = 300): {
  requests: RawRequestRecord[];
  storage: StorageItem[];
} {
  const safeLimit = Math.max(1, Math.min(limit, 1000));
  const reqRows = db
    .prepare(`
      SELECT phase, url, domain, method, resource_type, is_third_party,
             tracker_vendor, tracker_category
      FROM requests WHERE scan_id = ? LIMIT ?
    `)
    .all(id, safeLimit) as Array<{
      phase: RawRequestRecord["phase"];
      url: string;
      domain: string;
      method: string;
      resource_type: string;
      is_third_party: number;
      tracker_vendor: string | null;
      tracker_category: string | null;
    }>;

  const storageRows = db
    .prepare(`
      SELECT phase, kind, name, domain, value_preview
      FROM storage_items WHERE scan_id = ? LIMIT ?
    `)
    .all(id, safeLimit) as Array<{
      phase: StorageItem["phase"];
      kind: StorageItem["kind"];
      name: string;
      domain: string;
      value_preview: string;
    }>;

  return {
    requests: reqRows.map((r) => ({
      phase: r.phase,
      url: r.url,
      domain: r.domain,
      method: r.method,
      resourceType: r.resource_type,
      isThirdParty: r.is_third_party === 1,
      trackerVendor: r.tracker_vendor,
      trackerCategory: r.tracker_category
    })),
    storage: storageRows.map((s) => ({
      phase: s.phase,
      kind: s.kind,
      name: s.name,
      domain: s.domain,
      valuePreview: s.value_preview
    }))
  };
}

export function listFlaggedSites(minPostRejectCount = 1, limit = 50): ScanSummary[] {
  const safeLimit = Math.max(1, Math.min(limit, 200));
  const rows = db
    .prepare(`
      SELECT summary_json FROM scans
      WHERE reject_status = 'confirmed' AND post_reject_tracker_count >= ?
      ORDER BY post_reject_tracker_count DESC, created_at DESC
      LIMIT ?
    `)
    .all(minPostRejectCount, safeLimit) as Array<{ summary_json: string }>;
  return rows.map((r) => JSON.parse(r.summary_json) as ScanSummary);
}

export function diffScans(scanIdA: string, scanIdB: string): ScanDiff | null {
  const a = getScanSummary(scanIdA);
  const b = getScanSummary(scanIdB);
  if (!a || !b) return null;

  const setA = new Set(a.postRejectTrackers.map((t) => `${t.vendor} (${t.domain})`));
  const setB = new Set(b.postRejectTrackers.map((t) => `${t.vendor} (${t.domain})`));

  return {
    scanIdA,
    scanIdB,
    urlA: a.url,
    urlB: b.url,
    newlyPersistentTrackers: [...setB].filter((x) => !setA.has(x)),
    resolvedTrackers: [...setA].filter((x) => !setB.has(x)),
    stillPersistentTrackers: [...setB].filter((x) => setA.has(x)),
    rejectStatusChanged:
      a.rejectStatus !== b.rejectStatus
        ? { from: a.rejectStatus, to: b.rejectStatus }
        : null
  };
}
