import type { Metadata } from "next";
import { DumpView } from "@/components/dump-view";

export const metadata: Metadata = {
  title: "Dump",
  description: "Dump a bill, receipt, or passing thought. Daystack sorts it into a clear next step.",
};

export default function DumpPage() {
  return <DumpView />;
}
