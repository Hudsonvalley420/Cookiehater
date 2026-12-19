import crypto from "node:crypto";
import { chromium, type Frame, type Page } from "playwright";
import type {
  RawRequestRecord,
  RejectStatus,
  ScanOptions,
  ScanSummary,
  StorageDiff,
  StorageItem,
  TrackerMatch
} from "@cookie-audit/shared";
import { saveScan } from "./db.js";
import { assertSafeUrl } from "./ssrf.js";
import { getRegistrableDomain, matchTracker } from "./trackers.js";

type Phase = "pre_consent" | "post_click" | "post_reload";

const CMP_SIGNATURES: Array<{ name: string; selector: string; rejectSelectors: string[] }> = [
  {
    name: "OneTrust",
    selector: "#onetrust-banner-sdk, #onetrust-consent-sdk",
    rejectSelectors: ["#onetrust-reject-all-handler", ".onetrust-close-btn-handler"]
  },
  {
    name: "Cookiebot",
    selector: "#CybotCookiebotDialog",
    rejectSelectors: [
      "#CybotCookiebotDialogBodyButtonDecline",
      "#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll"
    ]
  },
  {
    name: "Didomi",
    selector: "#didomi-host, #didomi-popup",
    rejectSelectors: ["#didomi-notice-disagree-button", "button[aria-label*='Disagree' i]"]
  },
  {
    name: "Usercentrics",
    selector: "#usercentrics-root, #usercentrics-cmp-ui",
    rejectSelectors: ["button[data-testid='uc-deny-all-button']"]
  },
  {
    name: "CookieYes",
    selector: ".cky-consent-container",
    rejectSelectors: [".cky-btn-reject", "button[data-cky-tag='reject-button']"]
  },
  {
    name: "Quantcast",
    selector: ".qc-cmp2-container",
    rejectSelectors: ["button.qc-cmp2-summary-buttons button:has-text('DISAGREE')"]
  },
  {
    name: "Klaro",
    selector: ".klaro .cookie-notice",
    rejectSelectors: [".klaro .cn-decline"]
  }
];

const REJECT_TEXT_PATTERNS = [
  /reject\s*all/i,
  /decline\s*all/i,
  /deny\s*all/i,
  /only\s*(essential|necessary)/i,
  /necessary\s*only/i,
  /refuse\s*all/i,
  /continue\s*without\s*accepting/i,
  /alle\s*ablehnen/i,
  /tout\s*refuser/i,
  /rechazar\s*todo/i,
  /rifiuta\s*tutto/i,
  /^reject$/i,
  /^decline$/i,
  /^deny$/i
];

async function detectCmp(page: Page): Promise<{ name: string; rejectSelectors: string[] } | null> {
  for (const cmp of CMP_SIGNATURES) {
    const count = await page.locator(cmp.selector).count().catch(() => 0);
    if (count > 0) return { name: cmp.name, rejectSelectors: cmp.rejectSelectors };
  }
  return null;
}

async function tryClickReject(
  page: Page,
  cmp: { name: string; rejectSelectors: string[] } | null
): Promise<{ clicked: boolean; label: string | null }> {
  const frames: Frame[] = page.frames();

  // 1. Try known CMP selectors first
  if (cmp) {
    for (const selector of cmp.rejectSelectors) {
      for (const frame of frames) {
        const loc = frame.locator(selector).first();
        if ((await loc.isVisible({ timeout: 500 }).catch(() => false))) {
          const text = (await loc.innerText().catch(() => "")) || selector;
          await loc.click({ timeout: 3000 }).catch(() => null);
          return { clicked: true, label: text.trim().slice(0, 80) };
        }
      }
    }
  }

  // 2. Fallback heuristic scan across buttons & role=button inside main frame & iframes
  for (const frame of frames) {
    const found = await frame
      .evaluate((patterns: string[]) => {
        const regexes = patterns.map((p) => new RegExp(p, "i"));
        const candidates = Array.from(
          document.querySelectorAll("button, a, [role='button'], input[type='button']")
        ) as HTMLElement[];

        for (const el of candidates) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const label = (
            el.innerText ||
            el.getAttribute("aria-label") ||
            (el as HTMLInputElement).value ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim();
          if (!label || label.length > 60) continue;
          if (regexes.some((rx) => rx.test(label))) {
            el.click();
            return label;
          }
        }
        return null;
      }, REJECT_TEXT_PATTERNS.map((r) => r.source))
      .catch(() => null);

    if (found) {
      return { clicked: true, label: found };
    }
  }

  return { clicked: false, label: null };
}

async function snapshotStorage(page: Page, phase: Phase): Promise<StorageItem[]> {
  const items: StorageItem[] = [];
  const cookies = await page.context().cookies().catch(() => []);
  for (const c of cookies) {
    items.push({
      phase,
      kind: "cookie",
      name: c.name,
      domain: c.domain,
      valuePreview: c.value.slice(0, 48)
    });
  }

  const webStorage = await page
    .evaluate(() => {
      const read = (store: Storage) => {
        const out: Array<{ name: string; value: string }> = [];
        for (let i = 0; i < store.length; i++) {
          const key = store.key(i);
          if (!key) continue;
          out.push({ name: key, value: (store.getItem(key) ?? "").slice(0, 48) });
        }
        return out;
      };
      return {
        local: read(window.localStorage),
        session: read(window.sessionStorage)
      };
    })
    .catch(() => ({ local: [], session: [] }));

  const host = new URL(page.url()).hostname;
  for (const l of webStorage.local) {
    items.push({ phase, kind: "localStorage", name: l.name, domain: host, valuePreview: l.value });
  }
  for (const s of webStorage.session) {
    items.push({ phase, kind: "sessionStorage", name: s.name, domain: host, valuePreview: s.value });
  }
  return items;
}

function diffKeys(
  storage: StorageItem[],
  kind: StorageItem["kind"]
): StorageDiff {
  const pre = new Set(storage.filter((s) => s.phase === "pre_consent" && s.kind === kind).map((s) => s.name));
  const postClick = new Set(storage.filter((s) => s.phase === "post_click" && s.kind === kind).map((s) => s.name));
  const postReload = new Set(storage.filter((s) => s.phase === "post_reload" && s.kind === kind).map((s) => s.name));

  return {
    addedAfterReject: [...postClick].filter((k) => !pre.has(k)),
    removedAfterReject: [...pre].filter((k) => !postClick.has(k)),
    persistedAfterReload: [...postReload].filter((k) => pre.has(k) || postClick.has(k))
  };
}

function aggregateTrackers(requests: RawRequestRecord[], targetPhase: Phase): TrackerMatch[] {
  const map = new Map<string, TrackerMatch>();
  for (const r of requests) {
    if (r.phase !== targetPhase || !r.trackerVendor) continue;
    const key = `${r.trackerVendor}|${r.domain}`;
    const existing = map.get(key);
    if (existing) {
      existing.requestCount += 1;
      if (!existing.phases.includes(r.phase)) existing.phases.push(r.phase);
    } else {
      map.set(key, {
        domain: r.domain,
        vendor: r.trackerVendor,
        category: r.trackerCategory ?? "unknown",
        requestCount: 1,
        phases: [r.phase]
      });
    }
  }
  return [...map.values()].sort((a, b) => b.requestCount - a.requestCount);
}

export async function runScan(options: ScanOptions): Promise<ScanSummary> {
  const safeUrl = await assertSafeUrl(options.url);
  const scanId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const proxyServer = options.proxyUrl ?? process.env.DEFAULT_PROXY_URL;
  const requests: RawRequestRecord[] = [];
  const storage: StorageItem[] = [];

  let phase: Phase = "pre_consent";
  let finalUrl = safeUrl.toString();
  let cmpDetected: string | null = null;
  let rejectStatus: RejectStatus = "no_banner";
  let rejectLabel: string | null = null;
  let errorMessage: string | null = null;

  const browser = await chromium.launch({
    headless: true,
    proxy: proxyServer ? { server: proxyServer } : undefined
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      extraHTTPHeaders: options.useGpc ? { "Sec-GPC": "1" } : undefined
    });

    const page = await context.newPage();
    const firstPartyDomain = getRegistrableDomain(safeUrl.hostname);

    page.on("request", (req) => {
      try {
        const reqUrl = new URL(req.url());
        if (reqUrl.protocol !== "http:" && reqUrl.protocol !== "https:") return;
        const reqDomain = getRegistrableDomain(reqUrl.hostname);
        const isThirdParty = reqDomain !== firstPartyDomain;
        const match = matchTracker(req.url(), reqUrl.hostname);
        requests.push({
          phase,
          url: req.url().slice(0, 500),
          domain: reqUrl.hostname,
          method: req.method(),
          resourceType: req.resourceType(),
          isThirdParty,
          trackerVendor: match?.vendor ?? null,
          trackerCategory: match?.category ?? null
        });
      } catch {
        // Ignore non-URL requests (data:, blob:)
      }
    });

    const response = await page.goto(safeUrl.toString(), {
      waitUntil: "domcontentloaded",
      timeout: 30000
    });
    await page.waitForTimeout(options.waitMs);
    finalUrl = page.url();

    if (response && (response.status() === 403 || response.status() === 429)) {
      rejectStatus = "blocked";
    } else {
      const preCookies = await context.cookies();
      storage.push(...(await snapshotStorage(page, "pre_consent")));

      const cmp = await detectCmp(page);
      cmpDetected = cmp?.name ?? null;

      const clickResult = await tryClickReject(page, cmp);
      rejectLabel = clickResult.label;

      if (clickResult.clicked) {
        phase = "post_click";
        await page.waitForTimeout(2500);
        const postCookies = await context.cookies();
        storage.push(...(await snapshotStorage(page, "post_click")));

        const cookieChanged =
          JSON.stringify(preCookies.map((c) => `${c.name}=${c.value}`).sort()) !==
          JSON.stringify(postCookies.map((c) => `${c.name}=${c.value}`).sort());

        const bannerStillVisible = cmp
          ? await page.locator(cmp.selector).first().isVisible({ timeout: 500 }).catch(() => false)
          : false;

        rejectStatus = cookieChanged || !bannerStillVisible ? "confirmed" : "unconfirmed";

        // Reload in the same context to detect trackers ignoring the reject cookie
        phase = "post_reload";
        await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForTimeout(options.waitMs);
        storage.push(...(await snapshotStorage(page, "post_reload")));
      } else {
        rejectStatus = cmp ? "unconfirmed" : "no_banner";
      }
    }
  } catch (err) {
    rejectStatus = "error";
    errorMessage = err instanceof Error ? err.message : String(err);
  } finally {
    await browser.close();
  }

  const summary: ScanSummary = {
    id: scanId,
    url: safeUrl.toString(),
    finalUrl,
    createdAt,
    cmpDetected,
    rejectStatus,
    rejectLabel,
    usedGpc: options.useGpc,
    proxyRegion: proxyServer ? "custom-proxy" : "direct",
    preConsentTrackers: aggregateTrackers(requests, "pre_consent"),
    postRejectTrackers: aggregateTrackers(requests, "post_reload"),
    cookieDiff: diffKeys(storage, "cookie"),
    localStorageDiff: diffKeys(storage, "localStorage"),
    preConsentRequestCount: requests.filter((r) => r.phase === "pre_consent").length,
    postReloadRequestCount: requests.filter((r) => r.phase === "post_reload").length,
    errorMessage
  };

  saveScan(summary, requests, storage);
  return summary;
}
