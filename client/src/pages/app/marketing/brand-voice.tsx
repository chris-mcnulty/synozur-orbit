import type { ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { AtSign, Building2, Image, Mic, Palette, Sparkles } from "lucide-react";
import AppLayout from "@/components/layout/AppLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageFeatureGate } from "@/components/UpgradePrompt";
import { WritingPerspectiveSettingsCard } from "@/components/marketing/writing-perspective";
import { PersonalVoiceCard } from "@/components/brand/PersonalVoiceCard";
import { SocialAccountVoices } from "@/components/brand/SocialAccountVoices";
import { BrandColorsCard } from "@/components/brand/BrandColorsCard";
import { TypographyCard } from "@/components/brand/TypographyCard";
import { BRAND_VOICE_TABS, brandVoiceHref, isBrandVoiceTab, type BrandVoiceTab } from "@/lib/brand-voice";

const TAB_META: Record<BrandVoiceTab, { label: string; icon: typeof Mic; description: string }> = {
  company: { label: "Company voice", icon: Building2, description: "The writing perspective every generator starts from." },
  personal: { label: "Your voice", icon: Mic, description: "How drafts sound when Orbit writes as you." },
  accounts: { label: "Social accounts", icon: AtSign, description: "Per-account voice overrides for social posts." },
  visual: { label: "Visual identity", icon: Palette, description: "Brand colors, fonts and approved images." },
};

/** Which voice each kind of draft uses, so people know what to edit. */
const VOICE_USE = [
  { what: "Social posts", uses: "The account's voice, if it sets one; otherwise the company voice.", tab: "accounts" as const },
  { what: "Newsletters, emails and content", uses: "The company voice.", tab: "company" as const },
  { what: "Sales outreach emails and LinkedIn messages", uses: "Your voice, so drafts sound like you.", tab: "personal" as const },
];

function WhichVoice() {
  return (
    <Card data-testid="card-which-voice">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2"><Sparkles className="h-4 w-4" /> Which voice each draft uses</CardTitle>
        <CardDescription>A choice made in a generator, or saved on a draft, overrides these for that draft only.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {VOICE_USE.map((row) => (
            <li key={row.what} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span className="font-medium">{row.what}</span>
              <span className="text-muted-foreground">
                {row.uses}{" "}
                <Link href={brandVoiceHref(row.tab)} className="underline underline-offset-2 hover:text-foreground">Edit {TAB_META[row.tab].label.toLowerCase()}</Link>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

const TAB_PANELS: Record<BrandVoiceTab, () => ReactNode> = {
  company: () => (
    <div className="space-y-6">
      <WritingPerspectiveSettingsCard />
      <WhichVoice />
    </div>
  ),
  personal: () => (
    <PageFeatureGate featureKey="salesOutreachCampaigns" label="Your voice" description="Your personal voice is used by Sales Outreach drafts. Upgrade to unlock this feature.">
      <PersonalVoiceCard />
    </PageFeatureGate>
  ),
  accounts: () => (
    <PageFeatureGate featureKey="socialAccounts" label="Social account voices" description="Connect social accounts and give each its own voice. Upgrade to unlock this feature.">
      <SocialAccountVoices />
    </PageFeatureGate>
  ),
  visual: () => (
    <div className="space-y-6">
      <BrandColorsCard />
      <TypographyCard />
      <Card data-testid="card-brand-assets-link">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div>
            <p className="font-medium flex items-center gap-2"><Image className="h-4 w-4" /> Approved images and logos</p>
            <p className="text-sm text-muted-foreground">Logos, product shots and other approved images are kept in the Visual/Brand Assets library.</p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/app/marketing/brand-library" data-testid="link-brand-library">Open Visual/Brand Assets</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  ),
};

/**
 * Brand & Voice: how Orbit writes and looks for you. The company writing
 * perspective (from Settings), your personal voice (from Outreach Settings),
 * each social account's voice, and brand colors and fonts (from Settings) are
 * tabs on one page. Radix mounts only the active tab.
 */
export default function BrandVoicePage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const requested = new URLSearchParams(search).get("tab");
  const tab: BrandVoiceTab = isBrandVoiceTab(requested) ? requested : "company";
  const setTab = (next: string) => {
    if (isBrandVoiceTab(next)) navigate(brandVoiceHref(next), { replace: true });
  };

  return (
    <AppLayout breadcrumbs={[{ label: "Marketing", href: "/app/marketing" }, { label: "Brand & Voice", href: brandVoiceHref() }, { label: TAB_META[tab].label }]}>
      <div className="p-6 max-w-4xl mx-auto space-y-6" data-testid="brand-voice-page">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-brand-voice-title">
            <Palette className="h-6 w-6 text-primary" /> Brand &amp; Voice
          </h1>
          <p className="text-muted-foreground text-sm mt-1">How Orbit writes and looks for you: company, personal and account voices, plus colors and fonts.</p>
        </div>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="flex flex-wrap h-auto gap-1" data-testid="brand-voice-tabs">
            {BRAND_VOICE_TABS.map((id) => {
              const { label, icon: Icon } = TAB_META[id];
              return (
                <TabsTrigger key={id} value={id} title={TAB_META[id].description} className="flex items-center gap-1" data-testid={`brand-voice-tab-${id}`}>
                  <Icon className="h-4 w-4" />
                  {label}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {BRAND_VOICE_TABS.map((id) => (
            <TabsContent key={id} value={id} className="mt-6" data-testid={`brand-voice-panel-${id}`}>
              {TAB_PANELS[id]()}
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </AppLayout>
  );
}
