// Shortcut: a single small inline SVG is reused for the header, settings, and
// footer. If the brand mark grows into an illustrated logo, move it to its own asset.
export function BrandMark({ className = "size-8" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-[10px] bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] ${className}`}
    >
      <svg viewBox="0 0 20 20" className="size-[55%] translate-x-[4%]" fill="currentColor" aria-hidden="true">
        <path d="M5.8 3.5a1 1 0 0 1 1.5-.87l9.1 6.5a1 1 0 0 1 0 1.74l-9.1 6.5a1 1 0 0 1-1.5-.87V3.5Z" />
      </svg>
    </span>
  );
}
