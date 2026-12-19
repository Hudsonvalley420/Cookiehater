import { z } from "zod";

export const RejectStatusSchema = z.enum([
  "confirmed",
  "unconfirmed",
  "no_banner",
  "blocked",
  "error"
]);

export type RejectStatus = z.infer<typeof RejectStatusSchema>;

export const ScanOptionsSchema = z.object({
  url: z.string().url(),
  useGpc: z.boolean().optional().default(true),
  proxyUrl: z.string().url().optional(),
  waitMs: z.number().int().min(1000).max(15000).optional().default(3500)
});

export type ScanOptions = z.infer<typeof ScanOptionsSchema>;

export interface TrackerMatch {
  domain: string;
  vendor: string;
  category: string;
  requestCount: number;
  phases: Array<"pre_consent" | "post_click" | "post_reload">;
}

export interface StorageItem {
  phase: "pre_consent" | "post_click" | "post_reload";
  kind: "cookie" | "localStorage" | "sessionStorage";
  name: string;
  domain: string;
  valuePreview: string;
}

export interface StorageDiff {
  addedAfterReject: string[];
  removedAfterReject: string[];
  persistedAfterReload: string[];
}

export interface RawRequestRecord {
  phase: "pre_consent" | "post_click" | "post_reload";
  url: string;
  domain: string;
  method: string;
  resourceType: string;
  isThirdParty: boolean;
  trackerVendor: string | null;
  trackerCategory: string | null;
}

export interface ScanSummary {
  id: string;
  url: string;
  finalUrl: string;
  createdAt: string;
  cmpDetected: string | null;
  rejectStatus: RejectStatus;
  rejectLabel: string | null;
  usedGpc: boolean;
  proxyRegion: string | null;
  preConsentTrackers: TrackerMatch[];
  postRejectTrackers: TrackerMatch[];
  cookieDiff: StorageDiff;
  localStorageDiff: StorageDiff;
  preConsentRequestCount: number;
  postReloadRequestCount: number;
  errorMessage: string | null;
}

export interface ScanDiff {
  scanIdA: string;
  scanIdB: string;
  urlA: string;
  urlB: string;
  newlyPersistentTrackers: string[];
  resolvedTrackers: string[];
  stillPersistentTrackers: string[];
  rejectStatusChanged: { from: RejectStatus; to: RejectStatus } | null;
}
