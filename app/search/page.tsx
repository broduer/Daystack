import { Suspense } from "react";
import type { Metadata } from "next";
import { SearchView } from "@/components/search-view";

export const metadata: Metadata = {
  title: "Search",
  description: "Search every Daystack card, open or closed, with filters for category, date range, and amount.",
};

export default function SearchPage() {
  return (
    <Suspense fallback={null}>
      <SearchView />
    </Suspense>
  );
}
