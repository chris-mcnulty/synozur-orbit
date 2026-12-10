import { cn } from "@/lib/utils";

export interface ScreenshotSource {
  /** Public URL of a WebP rendition. */
  src: string;
  /** Intrinsic pixel width of that rendition. */
  width: number;
}

export interface ScreenshotFrameProps {
  title: string;
  alt: string;
  /** Renditions ordered smallest first; the smallest is the fallback src. */
  sources: ScreenshotSource[];
  /** Intrinsic aspect ratio, used to reserve space before the image loads. */
  width: number;
  height: number;
  /** `sizes` attribute describing the rendered width. */
  sizes: string;
  className?: string;
  /** Set for above-the-fold images; defaults to lazy loading. */
  eager?: boolean;
  testId?: string;
  /**
   * For very wide screenshots: keep this minimum rendered width on small
   * screens and let the image scroll sideways inside the frame so text stays
   * legible, instead of shrinking it to fit.
   */
  scrollOnNarrow?: boolean;
}

/**
 * Real product screenshot inside the same window-chrome frame the drawn
 * home page panels use, so both kinds of preview look consistent.
 */
export function ScreenshotFrame({ title, alt, sources, width, height, sizes, className, eager, testId, scrollOnNarrow }: ScreenshotFrameProps) {
  const srcSet = sources.map(s => `${s.src} ${s.width}w`).join(", ");
  return (
    <figure
      className={cn("min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-primary/10", className)}
      data-testid={testId}
    >
      <div className="flex items-center gap-1.5 border-b border-border bg-muted/40 px-4 py-2.5" aria-hidden="true">
        <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" />
        <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" />
        <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" />
        <span className="ml-3 truncate text-xs text-muted-foreground">{title}</span>
      </div>
      <div className={cn(scrollOnNarrow && "overflow-x-auto")}>
        <img
          src={sources[0].src}
          srcSet={srcSet}
          sizes={sizes}
          width={width}
          height={height}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          className={cn("block h-auto w-full max-w-none", scrollOnNarrow && "min-w-[640px] md:min-w-0")}
        />
      </div>
    </figure>
  );
}
