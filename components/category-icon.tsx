import { Utensils, House, Wallet, ShoppingBag, Users, Sparkles, type LucideIcon } from "lucide-react";
import type { Category } from "@/lib/types";
import { cn } from "@/lib/utils";

export const CATEGORY_ICONS: Record<Category, LucideIcon> = {
  Food: Utensils,
  Home: House,
  Money: Wallet,
  Errand: ShoppingBag,
  People: Users,
  Other: Sparkles,
};

export function CategoryIcon({
  category,
  className,
  iconClassName,
}: {
  category: Category;
  className?: string;
  iconClassName?: string;
}) {
  const Icon = CATEGORY_ICONS[category];
  return (
    <span
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.06] bg-white/[0.045] text-ink",
        className,
      )}
    >
      <Icon className={cn("h-[18px] w-[18px]", iconClassName)} strokeWidth={1.8} />
    </span>
  );
}
