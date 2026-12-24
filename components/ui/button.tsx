import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-45 active:scale-[0.97]",
  {
    variants: {
      variant: {
        primary:
          "bg-accent text-accent-ink shadow-[0_16px_40px_-18px_rgba(201,242,107,0.6)] hover:bg-accent-strong",
        secondary:
          "border border-line bg-surface-2 text-ink hover:border-line-strong hover:bg-surface-3",
        outline: "border border-line-strong bg-transparent text-ink hover:bg-surface-2",
        ghost: "text-muted hover:bg-white/[0.05] hover:text-ink",
        danger: "border border-danger/25 bg-danger/10 text-danger hover:bg-danger/15",
        surface: "bg-surface-3 text-ink hover:bg-line-strong",
      },
      size: {
        sm: "h-9 gap-1.5 px-3.5 text-xs",
        md: "h-11 px-5 text-sm",
        lg: "h-13 px-6 text-base",
        icon: "h-11 w-11",
        "icon-sm": "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, type = "button", ...props },
  ref,
) {
  return <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
});
