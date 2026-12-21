import { BrandMark } from "@/components/brand-mark";

export function SiteFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className="relative z-10 border-t border-border/80">
      <div className="mx-auto grid w-full max-w-[1120px] gap-8 px-4 py-9 sm:grid-cols-2 sm:px-6 lg:grid-cols-[1.25fr_0.75fr_1fr] lg:gap-10 lg:px-8">
        <div>
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">Privacy</p>
          <p className="mt-3 max-w-sm text-[13px] leading-relaxed text-muted-foreground">
            No accounts and no analytics scripts. Direct links are checked on this site&apos;s server against an
            allowlist before your browser streams from the media host. Uploads are stored and processed by this
            platform. YouTube links return public metadata only; nothing is embedded.
          </p>
        </div>

        <div>
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">Formats</p>
          <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
            MP4 <span className="text-muted-foreground/50">/</span> WebM <span className="text-muted-foreground/50">/</span>{" "}
            HLS <span className="text-muted-foreground/50">/</span> DASH
            <span className="mt-1 block text-muted-foreground">
              Uploads are transcoded to H.264 + AAC HLS for wide browser support.
            </span>
          </p>
        </div>

        <div>
          <div className="flex items-center gap-2">
            <BrandMark className="size-5 rounded-md" />
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
              YouTube Lite
            </p>
          </div>
          <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
            &copy; {year} YouTube Lite. Independent project, not affiliated with YouTube or Google.
          </p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Stream or upload only media you own or are authorized to distribute.
          </p>
        </div>
      </div>
    </footer>
  );
}