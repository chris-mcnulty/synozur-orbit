/**
 * Small illustrative product panels for the home page. They are drawn in
 * code (not screenshots) so they always match the current theme. Content is
 * sample data only.
 */
import { AlertTriangle, CheckCircle2, FileText, Linkedin, Mail, Quote, Calendar, Sparkles } from "lucide-react";
import type { AreaId } from "./landing-content";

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

function IntelligencePreview() {
  const gaps = [
    { label: "Pricing clarity", you: 80, them: 45 },
    { label: "AI messaging", you: 55, them: 85 },
    { label: "Industry proof", you: 70, them: 60 },
  ];
  return (
    <Frame title="Orbit · Competitor watch">
      <div className="flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500 mt-0.5" />
        <div className="text-xs">
          <p className="font-medium">Competitor A changed its homepage message</p>
          <p className="text-muted-foreground mt-0.5">New headline focuses on AI agents. Suggested response added to your briefing.</p>
        </div>
      </div>
      <div className="space-y-2.5 pt-1">
        <p className="text-xs font-medium text-muted-foreground">Messaging strength: you vs. Competitor A</p>
        {gaps.map(g => (
          <div key={g.label} className="space-y-1">
            <p className="text-xs">{g.label}</p>
            <div className="flex gap-1.5">
              <div className="h-1.5 rounded-full bg-primary" style={{ width: `${g.you}%` }} />
            </div>
            <div className="flex gap-1.5">
              <div className="h-1.5 rounded-full bg-muted-foreground/40" style={{ width: `${g.them}%` }} />
            </div>
          </div>
        ))}
      </div>
    </Frame>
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

function AutomationPreview() {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri"];
  const items: Record<string, { label: string; tone: string }[]> = {
    Mon: [{ label: "LinkedIn · 9:00", tone: "bg-sky-500/15 text-sky-400" }],
    Tue: [{ label: "Newsletter", tone: "bg-primary/15 text-primary" }, { label: "X · 12:30", tone: "bg-muted text-foreground" }],
    Wed: [{ label: "Blog post", tone: "bg-emerald-500/15 text-emerald-400" }],
    Thu: [{ label: "Instagram", tone: "bg-pink-500/15 text-pink-400" }, { label: "Facebook", tone: "bg-blue-500/15 text-blue-400" }],
    Fri: [{ label: "LinkedIn · 8:15", tone: "bg-sky-500/15 text-sky-400" }],
  };
  return (
    <Frame title="Orbit · Master calendar">
      <div className="grid grid-cols-5 gap-1.5">
        {days.map(d => (
          <div key={d} className="min-h-[120px] rounded-md border border-border p-1.5">
            <p className="mb-1.5 text-[10px] font-medium text-muted-foreground">{d}</p>
            <div className="space-y-1">
              {items[d].map(i => (
                <div key={i.label} className={`rounded px-1.5 py-1 text-[10px] font-medium leading-tight ${i.tone}`}>{i.label}</div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs">
        <Sparkles className="h-4 w-4 shrink-0 text-primary" />
        <p><span className="font-medium">Content Advisor:</span> Wednesday has no social post. Schedule the case study carousel at 10:00.</p>
      </div>
    </Frame>
  );
}

function OutreachPreview() {
  return (
    <Frame title="Orbit · Outreach campaign">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">JR</div>
        <div className="text-xs">
          <p className="font-medium">Jordan Rivera · VP Operations</p>
          <p className="text-muted-foreground">Mid-size logistics firm · Chicago</p>
        </div>
        <span className="ml-auto rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400">Researched</span>
      </div>
      <div className="rounded-lg border border-border p-3 text-xs space-y-1.5">
        <p className="flex items-center gap-1.5 font-medium"><Mail className="h-3.5 w-3.5 text-primary" /> Draft email · in your voice</p>
        <p className="text-muted-foreground leading-relaxed">Hi Jordan, saw your team just opened a second Chicago hub. We help operations leaders cut planning time across sites, and I'll be at the Supply Chain Summit on the 14th…</p>
      </div>
      <div className="grid grid-cols-3 gap-2 text-[10px]">
        <div className="flex items-center gap-1 rounded-md bg-muted px-2 py-1.5"><Linkedin className="h-3 w-3" /> LinkedIn note</div>
        <div className="flex items-center gap-1 rounded-md bg-muted px-2 py-1.5"><Calendar className="h-3 w-3" /> Meeting goal</div>
        <div className="flex items-center gap-1 rounded-md bg-muted px-2 py-1.5"><CheckCircle2 className="h-3 w-3" /> Next step</div>
      </div>
      <div className="flex justify-end gap-2">
        <span className="rounded-md border border-border px-3 py-1.5 text-xs">Edit</span>
        <span className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white">Review &amp; send</span>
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
  switch (id) {
    case "intelligence": return <IntelligencePreview />;
    case "campaigns": return <CampaignPreview />;
    case "automation": return <AutomationPreview />;
    case "outreach": return <OutreachPreview />;
    case "product": return <ProductPreview />;
  }
}
