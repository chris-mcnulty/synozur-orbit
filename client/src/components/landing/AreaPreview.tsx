/**
 * Product previews for the home page areas. Intelligence, automation and
 * outreach show real Orbit screenshots; campaigns and product use small
 * panels drawn in code with sample data.
 */
import { CheckCircle2, FileText, Quote, Sparkles } from "lucide-react";
import type { AreaId } from "./landing-content";
import { ScreenshotFrame, type ScreenshotFrameProps } from "./ScreenshotFrame";

const SHOT_DIR = "/images/screenshots";
/** Area column is at most ~552px wide on desktop and full-width below lg. */
const AREA_SIZES = "(min-width: 1024px) 552px, calc(100vw - 3rem)";

const AREA_SCREENSHOTS: Partial<Record<AreaId, Omit<ScreenshotFrameProps, "sizes">>> = {
  intelligence: {
    title: "Orbit · Battle card",
    alt: "Orbit battle card comparing a competitor's strengths and weaknesses with your advantages, with options to push it to HubSpot or export a PDF",
    sources: [
      { src: `${SHOT_DIR}/orbit-battle-560.webp`, width: 560 },
      { src: `${SHOT_DIR}/orbit-battle-1120.webp`, width: 1120 },
    ],
    width: 1120,
    height: 1014,
  },
  automation: {
    title: "Orbit · Daily rotation campaign",
    alt: "Orbit daily rotation campaign with 144 posts generated across Facebook, Instagram and X, each featured item listed with its confirmed publishing date",
    sources: [
      { src: `${SHOT_DIR}/orbit-rotation-560.webp`, width: 560 },
      { src: `${SHOT_DIR}/orbit-rotation-1120.webp`, width: 1120 },
    ],
    width: 1120,
    height: 781,
  },
  outreach: {
    title: "Orbit · Review outreach draft",
    alt: "Orbit outreach draft review showing a personal email to a prospect, a Compliance clean check, and an Approve to Outlook button",
    sources: [
      { src: `${SHOT_DIR}/orbit-draft-560.webp`, width: 560 },
      { src: `${SHOT_DIR}/orbit-draft-1076.webp`, width: 1076 },
    ],
    width: 1076,
    height: 1088,
  },
};

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-card shadow-2xl shadow-primary/10 overflow-hidden" aria-hidden="true">
      <div className="flex items-center gap-1.5 border-b border-border bg-muted/40 px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" />
        <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" />
        <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" />
        <span className="ml-3 text-xs text-muted-foreground">{title}</span>
      </div>
      <div className="p-5 space-y-3">{children}</div>
    </div>
  );
}

function CampaignPreview() {
  const rows = [
    { label: "Campaign name", value: "Spring Partner Summit", quote: "Campaign: Spring Partner Summit" },
    { label: "Audience", value: "Operations leaders, mid-size firms", quote: "aimed at operations leaders at mid-size firms" },
    { label: "Dates", value: "Mar 3 – Apr 11", quote: "runs March 3 through April 11" },
  ];
  return (
    <Frame title="Orbit · Start from a brief">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <FileText className="h-3.5 w-3.5" /> From <span className="font-medium text-foreground">spring-summit-brief.pdf</span>
      </div>
      <div className="divide-y divide-border rounded-lg border border-border">
        {rows.map(r => (
          <div key={r.label} className="flex gap-3 p-3">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-primary mt-0.5" />
            <div className="min-w-0 text-xs">
              <p className="text-muted-foreground">{r.label}</p>
              <p className="font-medium">{r.value}</p>
              <p className="mt-1 flex items-center gap-1 italic text-muted-foreground"><Quote className="h-3 w-3" />{r.quote}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="flex justify-end">
        <span className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white">Fill in 12 details</span>
      </div>
    </Frame>
  );
}

function ProductPreview() {
  const lanes = [
    { title: "Now", items: ["Bulk approvals", "SSO for partners"] },
    { title: "Next", items: ["AI agent builder", "Usage analytics"] },
    { title: "Later", items: ["Mobile app"] },
  ];
  return (
    <Frame title="Orbit · Roadmap">
      <div className="grid grid-cols-3 gap-2">
        {lanes.map(l => (
          <div key={l.title} className="rounded-md border border-border p-2">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{l.title}</p>
            <div className="space-y-1.5">
              {l.items.map(i => <div key={i} className="rounded bg-muted px-2 py-1.5 text-[11px]">{i}</div>)}
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs">
        <Sparkles className="h-4 w-4 shrink-0 text-primary" />
        <p>Two competitors launched AI agents this quarter, and 14 customers voted for it. Consider moving <span className="font-medium">AI agent builder</span> to Now.</p>
      </div>
    </Frame>
  );
}

export function AreaPreview({ id }: { id: AreaId }) {
  const shot = AREA_SCREENSHOTS[id];
  if (shot) return <ScreenshotFrame {...shot} sizes={AREA_SIZES} testId={`screenshot-area-${id}`} />;
  switch (id) {
    case "campaigns": return <CampaignPreview />;
    case "product": return <ProductPreview />;
    default: return null;
  }
}
