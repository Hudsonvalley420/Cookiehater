import React, { useEffect, useState } from "react";
import type { ScanSummary } from "@cookie-audit/shared";

const DEFAULT_ENGINE =
  localStorage.getItem("cookie_audit_engine") || "http://localhost:3001";

export function App() {
  const [engineUrl, setEngineUrl] = useState(DEFAULT_ENGINE);
  const [url, setUrl] = useState("");
  const [proxyUrl, setProxyUrl] = useState("");
  const [useGpc, setUseGpc] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<ScanSummary | null>(null);
  const [history, setHistory] = useState<ScanSummary[]>([]);

  const base = engineUrl.replace(/\/+$/, "");

  async function refreshHistory() {
    try {
      const res = await fetch(`${base}/api/scans?limit=30`);
      if (!res.ok) return;
      const data = (await res.json()) as ScanSummary[];
      setHistory(data);
      if (!active && data.length > 0) setActive(data[0]);
    } catch {
      // Engine may be offline during initial config
    }
  }

  useEffect(() => {
    localStorage.setItem("cookie_audit_engine", engineUrl);
    refreshHistory();
  }, [engineUrl]);

  async function handleScan(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setScanning(true);
    setError(null);
    try {
      const res = await fetch(`${base}/api/scans`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          useGpc,
          proxyUrl: proxyUrl.trim() || undefined
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scan failed");
      setActive(data as ScanSummary);
      await refreshHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach engine");
    } finally {
      setScanning(false);
    }
  }

  return (
    <div className="wrap">
      <header>
        <div>
          <h1>CookieAudit</h1>
          <div className="muted">Auto-reject cookie banners &amp; log post-reject trackers</div>
        </div>
      </header>

      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}>
          <span className="muted" style={{ minWidth: 90 }}>Engine URL</span>
          <input
            type="text"
            value={engineUrl}
            onChange={(e) => setEngineUrl(e.target.value)}
            placeholder="http://localhost:3001"
          />
        </div>

        <form onSubmit={handleScan} className="row">
          <input
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com"
          />
          <input
            type="url"
            value={proxyUrl}
            onChange={(e) => setProxyUrl(e.target.value)}
            placeholder="Optional EU proxy URL"
          />
          <label className="muted" style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={useGpc}
              onChange={(e) => setUseGpc(e.target.checked)}
            />
            Send GPC
          </label>
          <button type="submit" disabled={scanning}>
            {scanning ? "Scanning..." : "Scan & Reject"}
          </button>
        </form>
        {error && <p style={{ color: "var(--danger)", marginBottom: 0 }}>{error}</p>}
      </div>

      {active && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>{active.url}</strong>
            <span className={`badge ${active.rejectStatus}`}>
              {active.rejectStatus}
              {active.cmpDetected ? ` · ${active.cmpDetected}` : ""}
            </span>
          </div>
          <div className="muted" style={{ marginTop: 6 }}>
            {new Date(active.createdAt).toLocaleString()} · Reject button:{" "}
            {active.rejectLabel ?? "none"} · GPC: {active.usedGpc ? "on" : "off"}
          </div>

          <div className="grid" style={{ marginTop: 14 }}>
            <div>
              <strong>Pre-consent trackers ({active.preConsentTrackers.length})</strong>
              <ul className="clean">
                {active.preConsentTrackers.length === 0 && (
                  <li className="muted">None detected before choice.</li>
                )}
                {active.preConsentTrackers.map((t) => (
                  <li key={`${t.vendor}-${t.domain}`}>
                    {t.vendor} <span className="muted">({t.domain}, {t.requestCount} req)</span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <strong>Post-reject reload trackers ({active.postRejectTrackers.length})</strong>
              <ul className="clean">
                {active.postRejectTrackers.length === 0 && (
                  <li className="muted">None reloaded after rejection.</li>
                )}
                {active.postRejectTrackers.map((t) => (
                  <li key={`${t.vendor}-${t.domain}`}>
                    <span className="badge danger" style={{ marginRight: 6 }}>persisted</span>
                    {t.vendor} <span className="muted">({t.domain}, {t.requestCount} req)</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="grid" style={{ marginTop: 14 }}>
            <div className="muted">
              <strong>Cookies:</strong> +{active.cookieDiff.addedAfterReject.length} added,{" "}
              -{active.cookieDiff.removedAfterReject.length} removed,{" "}
              {active.cookieDiff.persistedAfterReload.length} persisted
            </div>
            <div className="muted">
              <strong>localStorage:</strong> +{active.localStorageDiff.addedAfterReject.length} added,{" "}
              -{active.localStorageDiff.removedAfterReject.length} removed,{" "}
              {active.localStorageDiff.persistedAfterReload.length} persisted
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <strong>Recent occurrences ({history.length})</strong>
        <ul className="clean">
          {history.length === 0 && <li className="muted">No scans logged yet.</li>}
          {history.map((item) => (
            <li
              key={item.id}
              onClick={() => setActive(item)}
              style={{ cursor: "pointer", display: "flex", justifyContent: "space-between", gap: 8 }}
            >
              <span>{item.url}</span>
              <span className="muted">
                {item.rejectStatus} · {item.postRejectTrackers.length} post-reject
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
