import type { Metadata } from "next";
import { VaultView } from "@/components/vault-view";

export const metadata: Metadata = {
  title: "Vault",
  description: "Every bill and renewal with a countdown, repeat cycle, and the total due this month.",
};

export default function VaultPage() {
  return <VaultView />;
}
