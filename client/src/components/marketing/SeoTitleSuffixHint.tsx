/**
 * Shown under an asset title field when the title ends with a website SEO
 * suffix ("… | The Synozur Alliance"). Offers a one-click clip; the title is
 * only changed when the user clicks.
 */
import { useQuery } from "@tanstack/react-query";
import { Scissors } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getTabMarketId } from "@/lib/tabContext";
import { detectSeoTitleSuffix } from "@shared/seo-title-suffix";

export function SeoTitleSuffixHint({
  title,
  url,
  onClip,
  testIdPrefix = "seo-suffix",
}: {
  title: string;
  url?: string | null;
  onClip: (clipped: string) => void;
  testIdPrefix?: string;
}) {
  const { data: profile } = useQuery<{ companyName?: string | null } | null>({
    queryKey: ["/api/company-profile", getTabMarketId()],
    queryFn: async () => {
      const r = await fetch("/api/company-profile", { credentials: "include" });
      return r.ok ? r.json() : null;
    },
    staleTime: 5 * 60 * 1000,
  });

  const found = detectSeoTitleSuffix(title, { url, brandNames: [profile?.companyName] });
  if (!found) return null;

  return (
    <div className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground" data-testid={`${testIdPrefix}-hint`}>
      <span className="min-w-0">
        This title ends with a website name: <span className="font-medium text-foreground">“{found.suffix.trim()}”</span>. It will repeat in newsletters and posts.
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-6 shrink-0 gap-1 px-2 text-xs"
        onClick={() => onClip(found.clipped)}
        data-testid={`${testIdPrefix}-clip`}
      >
        <Scissors className="h-3 w-3" /> Remove it
      </Button>
    </div>
  );
}
