export interface TrackerRule {
  suffix: string;
  vendor: string;
  category: string;
}

// Starter rule set covering well-known trackers & CMP-bypass offenders.
// Extend by loading DuckDuckGo Tracker Radar or EasyPrivacy JSON at startup.
const RULES: TrackerRule[] = [
  { suffix: "clarity.ms", vendor: "Microsoft Clarity", category: "session_replay" },
  { suffix: "hs-scripts.com", vendor: "HubSpot", category: "crm_analytics" },
  { suffix: "hs-analytics.net", vendor: "HubSpot", category: "crm_analytics" },
  { suffix: "hscollectedforms.net", vendor: "HubSpot", category: "crm_analytics" },
  { suffix: "snap.licdn.com", vendor: "LinkedIn Insight", category: "ads" },
  { suffix: "px.ads.linkedin.com", vendor: "LinkedIn Insight", category: "ads" },
  { suffix: "google-analytics.com", vendor: "Google Analytics", category: "analytics" },
  { suffix: "analytics.google.com", vendor: "Google Analytics", category: "analytics" },
  { suffix: "googletagmanager.com", vendor: "Google Tag Manager", category: "tag_manager" },
  { suffix: "doubleclick.net", vendor: "Google DoubleClick", category: "ads" },
  { suffix: "googlesyndication.com", vendor: "Google Ads", category: "ads" },
  { suffix: "connect.facebook.net", vendor: "Meta Pixel", category: "ads" },
  { suffix: "facebook.com/tr", vendor: "Meta Pixel", category: "ads" },
  { suffix: "analytics.tiktok.com", vendor: "TikTok Pixel", category: "ads" },
  { suffix: "hotjar.com", vendor: "Hotjar", category: "session_replay" },
  { suffix: "hotjar.io", vendor: "Hotjar", category: "session_replay" },
  { suffix: "cdn.segment.com", vendor: "Segment", category: "analytics" },
  { suffix: "api.segment.io", vendor: "Segment", category: "analytics" },
  { suffix: "mixpanel.com", vendor: "Mixpanel", category: "analytics" },
  { suffix: "amplitude.com", vendor: "Amplitude", category: "analytics" },
  { suffix: "intercom.io", vendor: "Intercom", category: "crm_analytics" },
  { suffix: "bat.bing.com", vendor: "Microsoft Advertising", category: "ads" },
  { suffix: "sc-static.net", vendor: "Snap Pixel", category: "ads" },
  { suffix: "ads-twitter.com", vendor: "X Pixel", category: "ads" },
  { suffix: "fullstory.com", vendor: "FullStory", category: "session_replay" },
  { suffix: "sentry.io", vendor: "Sentry", category: "telemetry" },
  { suffix: "newrelic.com", vendor: "New Relic", category: "telemetry" },
  { suffix: "taboola.com", vendor: "Taboola", category: "ads" },
  { suffix: "outbrain.com", vendor: "Outbrain", category: "ads" },
  { suffix: "criteo.com", vendor: "Criteo", category: "ads" }
];

export function matchTracker(fullUrl: string, domain: string): { vendor: string; category: string } | null {
  const lowerUrl = fullUrl.toLowerCase();
  const lowerDomain = domain.toLowerCase();
  for (const rule of RULES) {
    if (rule.suffix.includes("/")) {
      if (lowerUrl.includes(rule.suffix)) {
        return { vendor: rule.vendor, category: rule.category };
      }
    } else if (lowerDomain === rule.suffix || lowerDomain.endsWith("." + rule.suffix)) {
      return { vendor: rule.vendor, category: rule.category };
    }
  }
  return null;
}

export function getRegistrableDomain(hostname: string): string {
  const parts = hostname.toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const sld = parts[parts.length - 2];
  const tld = parts[parts.length - 1];
  const twoPartTlds = new Set(["co", "com", "org", "net", "gov", "ac"]);
  if (tld.length === 2 && twoPartTlds.has(sld) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
}
