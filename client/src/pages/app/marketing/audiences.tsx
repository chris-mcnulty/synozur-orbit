import type { ReactNode } from "react";
import { useLocation, useSearch } from "wouter";
import { Ban, Filter, ShieldCheck, Tag } from "lucide-react";
import AppLayout, { NestedLayoutProvider } from "@/components/layout/AppLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageFeatureGate } from "@/components/UpgradePrompt";
import AudienceMembersPanel from "@/components/marketing/AudienceMembersPanel";
import { HubspotSubscriptionSync } from "@/components/marketing/HubspotSubscriptionSync";
import { AUDIENCE_TABS, audiencesHref, isAudienceTab, type AudienceTab } from "@/lib/audiences";
import { SegmentsPanel } from "@/pages/app/marketing/contacts";
import SubscriptionTypesPage from "@/pages/app/marketing/subscription-types";
import SendsPage from "@/pages/app/marketing/sends";

const TAB_META: Record<AudienceTab, { label: string; icon: typeof Filter; description: string }> = {
  audiences: {
    label: "Audiences",
    icon: Filter,
    description: "Rule-based, static and HubSpot-mirrored audiences, plus older recipient lists and saved contact groups.",
  },
  subscriptions: {
    label: "Subscriptions",
    icon: Tag,
    description: "The email preference types recipients opt in and out of, and how they map to HubSpot.",
  },
  suppressions: {
    label: "Suppressions",
    icon: Ban,
    description: "Addresses that never receive marketing email: bounces, unsubscribes and manual blocks.",
  },
};

const EMAIL_GATE = {
  featureKey: "directEmailDelivery",
  label: "Email Subscriptions",
  description: "Manage subscription types and recipient preferences. Upgrade to unlock this feature.",
};

// Each tab carries its own plan gate, so a plan with email delivery but not
// Marketing Contacts keeps its subscription and suppression screens.
const TAB_PANELS: Record<AudienceTab, () => ReactNode> = {
  audiences: () => (
    <PageFeatureGate featureKey="marketingContacts" label="Audiences" description="Rule-based, static and HubSpot-mirrored audiences. Upgrade to unlock this feature.">
      <AudienceMembersPanel legacyGroupsManager={<SegmentsPanel />} />
    </PageFeatureGate>
  ),
  subscriptions: () => (
    <PageFeatureGate {...EMAIL_GATE}>
      <div className="space-y-6">
        <SubscriptionTypesPage />
        <HubspotSubscriptionSync />
      </div>
    </PageFeatureGate>
  ),
  // Email Sends shows its own email-delivery upgrade card when that's off.
  suppressions: () => <SendsPage embeddedTab="suppressions" />,
};

/**
 * Audiences & Consent: who can be emailed and what they agreed to. Each tab
 * renders the existing panel or page; NestedLayoutProvider turns an embedded
 * page's AppLayout into a pass-through, and Radix mounts only the active tab.
 * Contacts' Audiences tab, Email Sends' Recipient Lists and Suppressions tabs,
 * the Subscription Types page and Settings' HubSpot subscription mapping
 * all moved here.
 */
export default function AudiencesPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const requested = new URLSearchParams(search).get("tab");
  const tab: AudienceTab = isAudienceTab(requested) ? requested : "audiences";

  const setTab = (next: string) => {
    if (!isAudienceTab(next)) return;
    // Drop item links (a selected audience) that belong to the tab being left.
    navigate(audiencesHref(next), { replace: true });
  };

  return (
    <AppLayout breadcrumbs={[{ label: "Marketing", href: "/app/marketing" }, { label: "Audiences & Consent", href: audiencesHref() }, { label: TAB_META[tab].label }]}>
      <div className="p-6 max-w-6xl mx-auto space-y-6" data-testid="audiences-page">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-audiences-title">
            <ShieldCheck className="h-6 w-6 text-primary" /> Audiences &amp; Consent
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Who you can email, and what each person agreed to receive.
          </p>
        </div>

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="flex flex-wrap h-auto gap-1" data-testid="audiences-tabs">
            {AUDIENCE_TABS.map((id) => {
              const { label, icon: Icon } = TAB_META[id];
              return (
                <TabsTrigger key={id} value={id} title={TAB_META[id].description} className="flex items-center gap-1" data-testid={`audiences-tab-${id}`}>
                  <Icon className="h-4 w-4" />
                  {label}
                </TabsTrigger>
              );
            })}
          </TabsList>

          {/* Embedded pages keep their own titles as section headings, scaled
              below the page title. */}
          <NestedLayoutProvider>
            {AUDIENCE_TABS.map((id) => (
              <TabsContent key={id} value={id} className="mt-6 [&_h1]:text-xl [&_h1]:font-semibold" data-testid={`audiences-panel-${id}`}>
                {TAB_PANELS[id]()}
              </TabsContent>
            ))}
          </NestedLayoutProvider>
        </Tabs>
      </div>
    </AppLayout>
  );
}
