import type { Metadata } from "next";
import { PantryView } from "@/components/pantry-view";

export const metadata: Metadata = {
  title: "Pantry",
  description: "Track food before it expires, get a simple meal idea, and copy an auto-generated shopping list.",
};

export default function PantryPage() {
  return <PantryView />;
}
