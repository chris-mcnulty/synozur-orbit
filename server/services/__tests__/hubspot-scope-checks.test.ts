import { describe, expect, it } from "vitest";
import { HUBSPOT_OAUTH_SCOPES } from "@shared/schema";
import {
  hasHubspotEmailScopes,
  hasHubspotMarketingEmailScopes,
} from "../hubspot-integration";

describe("HubSpot OAuth scope checks", () => {
  it("accepts the full HUBSPOT_OAUTH_SCOPES grant for email sync", () => {
    expect(hasHubspotEmailScopes({ scopes: [...HUBSPOT_OAUTH_SCOPES] })).toBe(true);
  });

  it("accepts connections with communication_preferences.read_write and timeline", () => {
    expect(
      hasHubspotEmailScopes({
        scopes: ["communication_preferences.read_write", "timeline"],
      }),
    ).toBe(true);
  });

  it("remains compatible with legacy communication_preferences.read + write + timeline grants", () => {
    expect(
      hasHubspotEmailScopes({
        scopes: [
          "communication_preferences.read",
          "communication_preferences.write",
          "timeline",
        ],
      }),
    ).toBe(true);
  });

  it("trims whitespace around granted scope names", () => {
    expect(
      hasHubspotEmailScopes({
        scopes: [" communication_preferences.read_write ", " timeline "],
      }),
    ).toBe(true);
  });

  it("returns false when timeline or communication-preferences write scope is missing", () => {
    expect(hasHubspotEmailScopes({ scopes: [] })).toBe(false);
    expect(
      hasHubspotEmailScopes({
        scopes: ["crm.objects.contacts.read", "crm.objects.contacts.write"],
      }),
    ).toBe(false);
    expect(
      hasHubspotEmailScopes({
        scopes: ["communication_preferences.read", "timeline"],
      }),
    ).toBe(false);
    expect(
      hasHubspotEmailScopes({
        scopes: ["communication_preferences.write", "timeline"],
      }),
    ).toBe(false);
    expect(
      hasHubspotEmailScopes({
        scopes: ["communication_preferences.read_write"],
      }),
    ).toBe(false);
  });

  it("reports marketing-email scope separately from HUBSPOT_OAUTH_SCOPES", () => {
    expect(hasHubspotMarketingEmailScopes({ scopes: [...HUBSPOT_OAUTH_SCOPES] })).toBe(false);
    expect(
      hasHubspotMarketingEmailScopes({
        scopes: [...HUBSPOT_OAUTH_SCOPES, "marketing-email"],
      }),
    ).toBe(true);
  });
});
