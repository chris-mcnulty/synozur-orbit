/**
 * Create a UTM-tagged tracked short link. Used inside a campaign's Links tab
 * (campaign fixed) and from Marketing → Performance, where the campaign is
 * optional so a link for a one-off email or post doesn't need a campaign.
 * After creation the short link is shown with a copy button, ready to paste.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Check, Copy, Loader2 } from "lucide-react";

interface UtmFields {
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  utmTerm: string;
}

const EMPTY_UTM: UtmFields = { utmSource: "", utmMedium: "", utmCampaign: "", utmContent: "", utmTerm: "" };
const NO_CAMPAIGN = "__none__";

export function NewTrackedLinkDialog({
  open,
  onOpenChange,
  campaignId,
  campaignName,
  defaultUtmCampaign,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When set, the link belongs to this campaign and no picker is shown. */
  campaignId?: string;
  campaignName?: string;
  defaultUtmCampaign?: string;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const fixedCampaign = !!campaignId;

  const [destinationUrl, setDestinationUrl] = useState("");
  const [label, setLabel] = useState("");
  const [utm, setUtm] = useState<UtmFields>(EMPTY_UTM);
  const [pickedCampaignId, setPickedCampaignId] = useState(NO_CAMPAIGN);
  const [created, setCreated] = useState<{ shortUrl: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const { data: campaignOptions = [] } = useQuery<Array<{ id: string; name: string }>>({
    queryKey: ["/api/campaigns", "tracked-link-picker"],
    enabled: open && !fixedCampaign,
    queryFn: async () => {
      const r = await fetch("/api/campaigns", { credentials: "include" });
      if (!r.ok) return [];
      const j = await r.json();
      const list = Array.isArray(j) ? j : (j?.items ?? []);
      return list
        .filter((c: any) => c?.id && c?.name && c.status !== "deleted")
        .map((c: any) => ({ id: c.id, name: c.name }));
    },
  });

  // Fresh form each time the dialog opens; campaign links start with the
  // campaign's UTM campaign value.
  useEffect(() => {
    if (!open) return;
    setDestinationUrl("");
    setLabel("");
    setUtm({ ...EMPTY_UTM, utmCampaign: defaultUtmCampaign || "" });
    setPickedCampaignId(NO_CAMPAIGN);
    setCreated(null);
    setCopied(false);
  }, [open, defaultUtmCampaign]);

  const effectiveCampaignId = fixedCampaign ? campaignId : (pickedCampaignId === NO_CAMPAIGN ? undefined : pickedCampaignId);

  const createMutation = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/marketing-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          destinationUrl: destinationUrl.trim(),
          label: label.trim() || (campaignName ? `${campaignName} link` : undefined),
          campaignId: effectiveCampaignId,
          utmSource: utm.utmSource || undefined,
          utmMedium: utm.utmMedium || undefined,
          utmCampaign: utm.utmCampaign || undefined,
          utmContent: utm.utmContent || undefined,
          utmTerm: utm.utmTerm || undefined,
          applyUtmsToDestination: true,
        }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || "Failed to create link");
      }
      return r.json() as Promise<{ slug: string; shortUrl?: string }>;
    },
    onSuccess: (row) => {
      qc.invalidateQueries({ queryKey: ["/api/marketing-links"] });
      qc.invalidateQueries({ queryKey: ["/api/marketing-links/analytics"] });
      setCreated({ shortUrl: row.shortUrl || `${window.location.origin}/r/${row.slug}` });
    },
    onError: (err: Error) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const copy = async () => {
    if (!created) return;
    await navigator.clipboard.writeText(created.shortUrl);
    setCopied(true);
    toast({ title: "Copied to clipboard", description: created.shortUrl });
  };

  const setField = (key: keyof UtmFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setUtm(p => ({ ...p, [key]: e.target.value }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{created ? "Tracked link ready" : "New Tracked Link"}</DialogTitle>
          <DialogDescription>
            {created
              ? "Paste this link into your email, post or page. Clicks are counted under Marketing → Performance."
              : "Build a UTM-tagged short link. The UTM tags are added to your destination, and every click is counted."}
          </DialogDescription>
        </DialogHeader>

        {created ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Input readOnly value={created.shortUrl} className="font-mono text-sm" data-testid="input-created-link" onFocus={e => e.currentTarget.select()} />
              <Button variant="outline" size="sm" className="gap-1.5 shrink-0" onClick={copy} data-testid="button-copy-created-link">
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} Copy
              </Button>
            </div>
            <div className="flex justify-end">
              <Button onClick={() => onOpenChange(false)} data-testid="button-done-link">Done</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-3">
              <div>
                <Label htmlFor="link-destination">Destination URL</Label>
                <Input id="link-destination" value={destinationUrl} onChange={e => setDestinationUrl(e.target.value)} placeholder="https://example.com/landing-page" data-testid="input-link-destination" />
              </div>
              <div>
                <Label htmlFor="link-label">Label (optional)</Label>
                <Input id="link-label" value={label} onChange={e => setLabel(e.target.value)} placeholder={campaignName ? `${campaignName} – LinkedIn` : "Winter newsletter – white paper"} data-testid="input-link-label" />
              </div>
              {!fixedCampaign && (
                <div>
                  <Label>Campaign (optional)</Label>
                  <Select value={pickedCampaignId} onValueChange={setPickedCampaignId}>
                    <SelectTrigger data-testid="select-link-campaign"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_CAMPAIGN}>No campaign</SelectItem>
                      {campaignOptions.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="utm-source" className="text-xs">UTM Source</Label>
                  <Input id="utm-source" value={utm.utmSource} onChange={setField("utmSource")} placeholder="linkedin" data-testid="input-utm-source" />
                </div>
                <div>
                  <Label htmlFor="utm-medium" className="text-xs">UTM Medium</Label>
                  <Input id="utm-medium" value={utm.utmMedium} onChange={setField("utmMedium")} placeholder="social" data-testid="input-utm-medium" />
                </div>
                <div>
                  <Label htmlFor="utm-campaign" className="text-xs">UTM Campaign</Label>
                  <Input id="utm-campaign" value={utm.utmCampaign} onChange={setField("utmCampaign")} placeholder="spring-launch" data-testid="input-utm-campaign" />
                </div>
                <div>
                  <Label htmlFor="utm-content" className="text-xs">UTM Content</Label>
                  <Input id="utm-content" value={utm.utmContent} onChange={setField("utmContent")} placeholder="hero-cta" data-testid="input-utm-content" />
                </div>
                <div className="col-span-2">
                  <Label htmlFor="utm-term" className="text-xs">UTM Term</Label>
                  <Input id="utm-term" value={utm.utmTerm} onChange={setField("utmTerm")} placeholder="optional keyword" data-testid="input-utm-term" />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel-link">Cancel</Button>
              <Button onClick={() => createMutation.mutate()} disabled={!destinationUrl.trim() || createMutation.isPending} data-testid="button-create-link">
                {createMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Create Link"}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
