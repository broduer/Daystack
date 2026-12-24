import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none tracking-wide",
  {
    variants: {
      tone: {
        neutral: "border-line bg-white/[0.035] text-muted",
        accent: "border-accent/25 bg-accent/10 text-accent",
        danger: "border-danger/25 bg-danger/10 text-danger",
        warn: "border-warn/25 bg-warn/10 text-warn",
        mint: "border-mint/25 bg-mint/10 text-mint",
        cool: "border-cool/25 bg-cool/10 text-cool",
        outline: "border-line-strong bg-transparent text-ink",
      },
      size: {
        sm: "px-2 py-0.5 text-[10px]",
        md: "px-2.5 py-1 text-[11px]",
        lg: "px-3 py-1.5 text-xs",
      },
    },
    defaultVariants: { tone: "neutral", size: "md" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, tone, size, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone, size }), className)} {...props} />;
}
