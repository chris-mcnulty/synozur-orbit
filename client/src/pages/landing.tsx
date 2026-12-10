import PublicLayout from "@/components/layout/PublicLayout";
import SEOHead from "@/components/SEOHead";
import { CURRENT_APP_VERSION } from "@shared/release";
import { Link } from "wouter";
import {
  ArrowRight, CheckCircle2, Shield, Users, FileText, Cpu, Lock, Sparkles,
  BarChart3, Megaphone, Handshake, Layers, MapPin, CalendarDays, Download, Table, FileDown, Plug,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { usePageTracking } from "@/hooks/use-page-tracking";
import { PRODUCT_AREAS, GTM_LOOP, INTEGRATIONS } from "@/components/landing/landing-content";
import { AreaPreview } from "@/components/landing/AreaPreview";
import { OrbitDiagram } from "@/components/landing/OrbitDiagram";
import { ScreenshotFrame } from "@/components/landing/ScreenshotFrame";

const landingJsonLd = [
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    "name": "The Synozur Alliance",
    "url": "https://www.synozur.com",
    "logo": "/brand/synozur-horizontal.png",
    "contactPoint": {
      "@type": "ContactPoint",
      "email": "contactus@synozur.com",
      "contactType": "sales"
    }
  },
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "name": "Orbit",
    "applicationCategory": "BusinessApplication",
    "operatingSystem": "Web",
    "description": "AI-powered go-to-market platform that connects market intelligence, campaign development, marketing automation, sales outreach and product management.",
    "offers": {
      "@type": "Offer",
      "price": "0",
      "priceCurrency": "USD",
      "description": "30-day free trial of Orbit's core features"
    },
    "author": {
      "@type": "Organization",
      "name": "The Synozur Alliance"
    },
    "featureList": [
      "Competitive intelligence and battlecards",
      "Campaign brief extraction and campaign planning",
      "AI content creation and repurposing",
      "Social publishing and marketing calendar",
      "Email newsletters with A/B testing",
      "Sales outreach campaigns and prospect research",
      "Product roadmap management",
      "HubSpot and Microsoft 365 integration",
      "Microsoft Entra SSO"
    ]
  }
];

const TRUST_BADGES = [
  { icon: Shield, label: "SOC 2 Type II" },
  { icon: Users, label: "Microsoft Entra SSO" },
  { icon: Lock, label: "Role-based access" },
  { icon: Cpu, label: "Multi-model AI via Azure AI Foundry" },
  { icon: FileText, label: "Audit trails" },
];

const AUDIENCES = [
  { icon: BarChart3, title: "Marketing leaders", desc: "Positioning, campaign plans and a calendar the whole team can see" },
  { icon: Megaphone, title: "Content & campaign teams", desc: "Briefs to drafts to scheduled posts and newsletters in one place" },
  { icon: Handshake, title: "Sales teams", desc: "Researched prospects, personal outreach, battlecards and meeting plans" },
  { icon: Layers, title: "Product managers", desc: "Roadmaps grounded in competitor moves and customer feedback" },
  { icon: MapPin, title: "GTM consultants", desc: "Separate client workspaces, cross-client access and branded deliverables" },
];

const PLANS = [
  { plan: "Trial", desc: "30 days of core features", features: ["Intelligence, campaigns, GTM planning and product roadmaps", "No credit card required"], highlight: true },
  { plan: "Free", desc: "Basic competitive monitoring", features: ["1 competitor", "Core features"] },
  { plan: "Pro & Enterprise", desc: "For Synozur clients", features: ["Full platform", "Multiple markets and brands"] },
];

function TrialCta({ size = "lg" }: { size?: "lg" | "md" }) {
  return (
    <Link
      href="/auth/signup"
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg bg-primary font-medium text-white shadow-lg shadow-primary/25 transition-all hover:bg-primary/90",
        size === "lg" ? "px-8 py-4 text-lg" : "px-6 py-3",
      )}
      data-testid="link-start-trial"
    >
      Start your 30-day trial <ArrowRight size={size === "lg" ? 20 : 18} />
    </Link>
  );
}

export default function Landing() {
  usePageTracking("/");

  return (
    <PublicLayout>
      <SEOHead
        title="Orbit — Go-to-Market Platform for Intelligence, Campaigns & Outreach | Synozur"
        description="Orbit connects market intelligence, campaign development, marketing automation, sales outreach and product management in one AI-powered go-to-market platform."
        path="/"
        jsonLd={landingJsonLd}
      />
      <article>
        {/* Hero */}
        <section aria-label="Hero" className="relative overflow-hidden px-6 pb-20 pt-16 md:pt-24">
          <div
            className="absolute inset-0 z-0 select-none bg-cover bg-center bg-no-repeat opacity-60"
            style={{ backgroundImage: "url('/images/hero-background.png')" }}
          />
          <div className="absolute inset-0 z-0 bg-gradient-to-b from-background/40 via-background/80 to-background" />

          <div className="relative z-10 mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-[1.1fr_1fr]">
            <div className="text-center lg:text-left">
              <img
                src="/brand/orbit-logo-white.png"
                alt="Orbit — Go-to-Market Platform by Synozur"
                className="mx-auto mb-6 h-20 object-contain lg:mx-0"
              />
              <Link
                href="/changelog"
                className="mb-6 inline-flex items-center gap-2 rounded-full bg-primary/10 px-4 py-1.5 text-sm font-medium text-primary hover:bg-primary/15"
                data-testid="link-whats-new"
              >
                <Sparkles size={14} />
                New in {CURRENT_APP_VERSION}: start any campaign from a brief
              </Link>
              <h1 className="mb-6 text-4xl font-bold leading-tight tracking-tight md:text-6xl">
                From market insight<br />
                <span className="text-primary">to booked meetings</span>
              </h1>
              <p className="mx-auto mb-8 max-w-xl text-lg leading-relaxed text-muted-foreground lg:mx-0">
                Orbit is one platform for your whole go-to-market team. It watches your market, turns a campaign brief into a plan and content, publishes across social and email, and helps sales reach the right people with personal outreach.
              </p>
              <div className="mb-4 flex flex-col justify-center gap-4 sm:flex-row lg:justify-start">
                <TrialCta />
                <Link
                  href="/auth/signin"
                  className="rounded-lg bg-muted px-8 py-4 text-center text-lg font-medium text-primary transition-all hover:bg-muted/80"
                  data-testid="link-login"
                >
                  Log in
                </Link>
              </div>
              <p className="text-sm text-muted-foreground">No credit card required. No sales call needed. 30 days of core features.</p>
            </div>

            <OrbitDiagram />
          </div>

          <div className="relative z-10 mx-auto mt-14 flex max-w-5xl flex-wrap justify-center gap-x-6 gap-y-3 text-xs text-muted-foreground">
            {TRUST_BADGES.map(b => (
              <div key={b.label} className="flex items-center gap-2">
                <b.icon size={16} className="text-primary" />
                <span>{b.label}</span>
              </div>
            ))}
          </div>
        </section>

        {/* The loop */}
        <section aria-label="How Orbit works" className="border-y border-border bg-card/30 px-6 py-16">
          <div className="mx-auto max-w-6xl">
            <p className="mb-3 text-center text-sm font-medium uppercase tracking-widest text-primary">How it fits together</p>
            <h2 className="mb-12 text-center text-3xl font-bold">One connected loop, not six separate tools</h2>
            <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
              {GTM_LOOP.map((step, i) => (
                <li key={step.title} className="relative rounded-xl border border-border bg-background p-4">
                  <span className="mb-3 flex h-7 w-7 items-center justify-center rounded-full border-2 border-primary text-xs font-bold text-primary">{i + 1}</span>
                  <h3 className="mb-1 font-semibold">{step.title}</h3>
                  <p className="text-sm text-muted-foreground">{step.desc}</p>
                </li>
              ))}
            </ol>
            <p className="mx-auto mt-8 max-w-3xl text-center text-sm text-muted-foreground">
              Everything shares the same picture of your market, your brand voice and your audience, so a competitor change can shape this week's posts, and a campaign brief can drive both the newsletter and the sales outreach.
            </p>
          </div>
        </section>

        {/* Dashboard showcase */}
        <section aria-labelledby="dashboard-showcase-title" className="px-6 py-16" data-testid="section-dashboard-showcase">
          <div className="mx-auto max-w-6xl">
            <p className="mb-3 text-center text-sm font-medium uppercase tracking-widest text-primary">The home dashboard</p>
            <h2 id="dashboard-showcase-title" className="mb-4 text-center text-3xl font-bold">Your go-to-market at a glance</h2>
            <p className="mx-auto mb-10 max-w-2xl text-center text-muted-foreground">
              Open Orbit to see what needs your attention, the latest changes in your market and your Orbit Score, all in one view.
            </p>
            <ScreenshotFrame
              title="Orbit · Home"
              alt="Orbit home dashboard showing the Orbit Score, a needs-your-attention bar with approvals, stale data, signals and action items, and live signals about competitor website changes"
              sources={[
                { src: "/images/screenshots/orbit-dashboard-1120.webp", width: 1120 },
                { src: "/images/screenshots/orbit-dashboard-2240.webp", width: 2240 },
              ]}
              width={2240}
              height={782}
              sizes="(min-width: 1200px) 1104px, (min-width: 768px) calc(100vw - 3rem), 640px"
              testId="screenshot-dashboard"
              scrollOnNarrow
            />
          </div>
        </section>

        {/* Area navigation */}
        <nav id="capabilities" aria-label="Product areas" className="scroll-mt-20 sticky top-20 z-20 border-b border-border bg-background/85 px-6 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-6xl gap-2 overflow-x-auto">
            {PRODUCT_AREAS.map(area => (
              <a
                key={area.id}
                href={`#area-${area.id}`}
                className="flex shrink-0 items-center gap-2 rounded-full bg-muted px-4 py-2 text-sm font-medium transition-colors hover:bg-primary hover:text-white"
                data-testid={`link-area-${area.id}`}
              >
                <area.icon size={16} />
                {area.name}
              </a>
            ))}
          </div>
        </nav>

        {/* Product areas */}
        {PRODUCT_AREAS.map((area, i) => (
          <section
            key={area.id}
            id={`area-${area.id}`}
            aria-labelledby={`area-title-${area.id}`}
            className={cn("scroll-mt-32 px-6 py-20", i % 2 === 1 && "border-y border-border bg-card/30")}
            data-testid={`section-area-${area.id}`}
          >
            <div className={cn("mx-auto grid max-w-6xl items-center gap-12 lg:grid-cols-2", i % 2 === 1 && "lg:[&>*:first-child]:order-2")}>
              <div>
                <p className="mb-3 flex items-center gap-2 text-sm font-medium uppercase tracking-widest text-primary">
                  <area.icon size={16} /> {area.name}
                </p>
                <h2 id={`area-title-${area.id}`} className="mb-4 text-3xl font-bold leading-tight">{area.headline}</h2>
                <p className="mb-8 leading-relaxed text-muted-foreground">{area.summary}</p>
                <div className="grid gap-6 sm:grid-cols-3">
                  {area.groups.map(group => (
                    <div key={group.title}>
                      <h3 className="mb-3 text-sm font-semibold">{group.title}</h3>
                      <ul className="space-y-2.5">
                        {group.items.map(item => (
                          <li key={item} className="flex gap-2 text-sm text-muted-foreground">
                            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-primary" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
              <AreaPreview id={area.id} />
            </div>
          </section>
        ))}

        {/* Methodology */}
        <section aria-label="Built on Synozur methodology" className="border-t border-border px-6 py-16">
          <div className="mx-auto max-w-4xl text-center">
            <p className="text-lg leading-relaxed text-muted-foreground">
              <span className="font-semibold text-foreground">Built on proven go-to-market methodology.</span>{" "}
              Orbit reflects how marketing, sales and product teams actually work together, refined through decades of go-to-market consulting by Synozur.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-4 text-sm">
              <a href="https://www.synozur.com/case-studies" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">View case studies</a>
              <span className="text-muted-foreground">|</span>
              <a href="https://orion.synozur.com/gtm" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Take the GTM Maturity Assessment</a>
            </div>
          </div>
        </section>

        {/* Who it's for */}
        <section aria-label="Who it's for" className="border-y border-border bg-card/30 px-6 py-20">
          <div className="mx-auto max-w-6xl">
            <p className="mb-3 text-center text-sm font-medium uppercase tracking-widest text-primary">Who it's for</p>
            <h2 className="mb-12 text-center text-3xl font-bold">Built for the entire go-to-market team</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {AUDIENCES.map(a => (
                <div key={a.title} className="rounded-xl border border-border bg-background p-5">
                  <a.icon size={24} className="mb-3 text-primary" />
                  <h3 className="mb-2 text-sm font-semibold">{a.title}</h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">{a.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Integrations */}
        <section aria-label="Integrations" className="px-6 py-20">
          <div className="mx-auto max-w-5xl text-center">
            <p className="mb-3 flex items-center justify-center gap-2 text-sm font-medium uppercase tracking-widest text-primary"><Plug size={16} /> Works with your stack</p>
            <h2 className="mb-4 text-3xl font-bold">Connects to the tools you already use</h2>
            <p className="mx-auto mb-10 max-w-2xl text-muted-foreground">
              Sign in with Microsoft, sync contacts with HubSpot, send from your own Outlook mailbox, and publish to your social accounts and website.
            </p>
            <div className="flex flex-wrap justify-center gap-2.5">
              {INTEGRATIONS.map(name => (
                <span key={name} className="rounded-full border border-border bg-card px-4 py-2 text-sm">{name}</span>
              ))}
            </div>
          </div>
        </section>

        {/* Enterprise */}
        <section aria-label="Enterprise ready" className="border-y border-border bg-card/30 px-6 py-20">
          <div className="mx-auto grid max-w-6xl items-start gap-12 md:grid-cols-2">
            <div>
              <p className="mb-3 text-sm font-medium uppercase tracking-widest text-primary">Enterprise ready</p>
              <h2 className="mb-6 text-3xl font-bold">Secure, governed and in your control</h2>
              <p className="mb-8 text-muted-foreground">
                Every workspace is isolated, every AI suggestion can be traced back to its source, and nothing is sent to a prospect or published without the controls your team sets.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  "SOC 2 Type II certified",
                  "Microsoft Entra ID SSO",
                  "Role-based access control",
                  "Isolated workspaces per company",
                  "SharePoint Embedded data residency",
                  "Encryption in transit and at rest",
                  "Complete audit logging",
                  "Microsoft Content AI Partner Program",
                ].map(item => (
                  <div key={item} className="flex items-center gap-2.5">
                    <CheckCircle2 size={16} className="shrink-0 text-primary" />
                    <span className="text-sm">{item}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-4">
              {[
                { icon: CalendarDays, title: "Multiple markets and brands", desc: "Run separate markets, brands or clients side by side, each with its own data." },
                { icon: Users, title: "Consultant access", desc: "Advisors can work across client workspaces with explicit permission." },
                { icon: Cpu, title: "Choice of AI models", desc: "Azure AI Foundry gives access to OpenAI, Claude and other models, with organization-wide defaults." },
              ].map(f => (
                <div key={f.title} className="flex gap-4 rounded-xl border border-border bg-background p-5">
                  <f.icon size={22} className="mt-0.5 shrink-0 text-primary" />
                  <div>
                    <h3 className="text-sm font-semibold">{f.title}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">{f.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Exports */}
        <section aria-label="Exports" className="px-6 py-20">
          <div className="mx-auto max-w-5xl">
            <div className="mb-12 text-center">
              <p className="mb-3 text-sm font-medium uppercase tracking-widest text-primary">Take it anywhere</p>
              <h2 className="mb-4 text-3xl font-bold">Share your work in the formats people use</h2>
            </div>
            <div className="grid gap-6 md:grid-cols-3">
              {[
                { icon: FileDown, category: "Branded PDFs", items: ["Competitive analysis reports", "Battlecards", "Product-scoped reports"] },
                { icon: FileText, category: "Word documents", items: ["Whitepapers and case studies", "Video scripts and podcast outlines", "Marketing plans"] },
                { icon: Table, category: "CSV exports", items: ["Gap analysis and recommendations", "Roadmap and feature lists", "SocialPilot post schedules"] },
              ].map(group => (
                <div key={group.category} className="rounded-xl border border-border bg-card p-6">
                  <group.icon size={26} className="mb-4 text-primary" />
                  <h3 className="mb-4 font-semibold">{group.category}</h3>
                  <ul className="space-y-2">
                    {group.items.map(item => (
                      <li key={item} className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Download size={13} className="shrink-0 text-primary" />
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Get started */}
        <section aria-label="Get started" className="relative overflow-hidden border-t border-border px-6 py-24">
          <div
            className="absolute inset-0 opacity-30"
            style={{ backgroundImage: "url('/images/orbit-background.png')", backgroundSize: "cover", backgroundPosition: "center" }}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/85 to-background/70" />
          <div className="relative z-10 mx-auto max-w-4xl text-center">
            <h2 className="mb-4 text-4xl font-bold">See your whole go-to-market in one place</h2>
            <p className="mx-auto mb-10 max-w-2xl text-lg text-muted-foreground">
              Start with a 30-day trial of Orbit's core features: competitive intelligence, campaigns, GTM planning and product roadmaps. Sales outreach and marketing automation are part of Enterprise.
            </p>
            <div className="mb-10 grid gap-4 text-left md:grid-cols-3">
              {PLANS.map(tier => (
                <div key={tier.plan} className={cn("rounded-xl border p-5", tier.highlight ? "border-primary/40 bg-primary/10" : "border-border bg-background/80")}>
                  <h3 className="text-lg font-bold">{tier.plan}</h3>
                  <p className="mb-3 text-sm text-muted-foreground">{tier.desc}</p>
                  <ul className="space-y-1.5 text-sm">
                    {tier.features.map(f => (
                      <li key={f} className="flex items-center gap-2"><CheckCircle2 size={14} className="text-primary" />{f}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <TrialCta />
            <p className="mt-4 text-sm text-muted-foreground">
              <Link href="/pricing" className="text-primary hover:underline">Compare plans</Link>
              {" · "}Questions? <a href="mailto:contactus@synozur.com" className="text-primary hover:underline">contactus@synozur.com</a>
            </p>
          </div>
        </section>
      </article>
    </PublicLayout>
  );
}
