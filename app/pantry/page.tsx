import { Suspense } from "react";
import type { Metadata } from "next";
import { PantryView } from "@/components/pantry-view";

export const metadata: Metadata = {
  title: "Pantry",
  description:
    "Track food before it expires, merge duplicate rows, get a simple meal idea, and copy, print, or share an auto-generated shopping list.",
};

export default function PantryPage() {
  return (
    <Suspense fallback={null}>
      <PantryView />
    </Suspense>
  );
}
