import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.local.cookieaudit",
  appName: "CookieAudit",
  webDir: "dist",
  server: {
    cleartext: true
  }
};

export default config;
