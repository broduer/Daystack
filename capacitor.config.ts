import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.daystack.app",
  appName: "Daystack",
  webDir: "out",
  backgroundColor: "#080907",
  ios: {
    contentInset: "automatic",
    backgroundColor: "#080907",
    preferredContentMode: "mobile",
  },
};

export default config;
