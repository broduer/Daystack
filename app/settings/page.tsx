import type { Metadata } from "next";
import { SettingsView } from "@/components/settings-view";

export const metadata: Metadata = {
  title: "Settings",
  description: "Background reminders, plus reminder history for the last twenty due reminders on this device, with Clear history and Undo.",
};

export default function SettingsPage() {
  return <SettingsView />;
}
