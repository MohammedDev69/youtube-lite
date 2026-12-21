import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";

export function SiteHeader({ onOpenSettings }: { onOpenSettings?: () => void }) {
  return (
    <header className="relative z-20 border-b border-border/80">
      <div className="mx-auto flex h-16 w-full max-w-[1120px] items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          aria-label="YouTube Lite home"
        >
          <BrandMark className="size-8" />
          <span className="text-[17px] font-bold tracking-[-0.035em] text-foreground">
            YouTube <span className="font-semibold text-muted-foreground">Lite</span>
          </span>
        </Link>

        {onOpenSettings && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onOpenSettings}
            aria-label="Open settings"
            title="Settings"
            className="size-11 rounded-full border border-border bg-surface/70 text-muted-foreground hover:border-border-strong hover:bg-surface-raised hover:text-foreground"
          >
            <SlidersHorizontal className="size-[18px]" aria-hidden="true" />
          </Button>
        )}
      </div>
    </header>
  );
}