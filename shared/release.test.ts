import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { CURRENT_APP_VERSION, APP_RELEASE_DATE, APP_RELEASE_DATE_LABEL, WHATS_NEW_HIGHLIGHTS, WHATS_NEW_SUMMARY } from "./release";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("product release consistency", () => {
  it("keeps current changelog entries aligned while preserving historical notes", () => {
    const canonical = read("public/changelog.md");
    const currentEntry = (text: string) => text.split(/^## \[/m)[1];
    expect(currentEntry(read("changelog.md"))).toBe(currentEntry(canonical));
    expect(canonical.match(/^## \[(.+?)\] - (.+)$/m)?.slice(1)).toEqual([CURRENT_APP_VERSION, APP_RELEASE_DATE]);
  });

  it("matches the backlog and user guide release identifiers", () => {
    const guide = read("public/user_guide.md");
    expect(guide).toContain(`# Synozur Orbit User Guide — v${CURRENT_APP_VERSION}`);
    expect(guide).toContain(`*Document Version: ${CURRENT_APP_VERSION}*`);
    expect(guide).toContain(`*Last Updated: ${APP_RELEASE_DATE_LABEL}*`);
    expect(read("public/backlog.md")).toContain(`## Current Release — ${CURRENT_APP_VERSION} (${APP_RELEASE_DATE_LABEL})`);
  });

  it("announces the implemented capabilities without losing their limits", () => {
    const splash = `${WHATS_NEW_SUMMARY} ${WHATS_NEW_HIGHLIGHTS.map(item => item.text).join(" ")}`;
    for (const feature of ["Ask Orbit", "Win / Loss Analysis", "saved views"]) expect(splash).toContain(feature);
    expect(splash).toContain("source excerpts");
    expect(splash).toContain("browser-local");
    expect(splash).toContain("monthly");
    expect(splash).toContain("approve");
    expect(read("client/src/pages/landing.tsx")).toContain("New in Orbit {CURRENT_APP_VERSION}");
    expect(read("client/src/pages/changelog.tsx")).toContain("version: CURRENT_APP_VERSION");
    expect(read("shared/schema.ts")).toContain('export { CURRENT_APP_VERSION, WHATS_NEW_HIGHLIGHTS, WHATS_NEW_SUMMARY } from "./release"');
  });

  it("documents the new workspaces and source boundaries", () => {
    const guide = read("public/user_guide.md");
    for (const heading of ["Ask Orbit", "Win / Loss Analysis", "Personal Saved Views", "Outreach Campaign Workspace"]) {
      expect(guide).toContain(`## ${heading}`);
    }
    expect(guide).toContain("200 attempts");
    expect(guide).toContain("exact quotations");
    expect(guide).toContain("this browser only");
    expect(guide).toContain("Win rate is wins divided by wins plus losses");
  });
});
