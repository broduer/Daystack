import type { Metadata } from "next";
import { WeekView } from "@/components/week-view";

export const metadata: Metadata = {
  title: "Week",
  description: "A seven-day view of your stack, loops closed, food money saved, and a Sunday Reset checklist.",
};

export default function WeekPage() {
  return <WeekView />;
}
