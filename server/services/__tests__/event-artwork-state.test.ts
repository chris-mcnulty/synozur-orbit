import { describe, expect, it } from "vitest";
import type { Conference, ConferenceImage, ConferenceSession } from "@shared/schema";
import { canReplaceEventArtwork, eventArtworkContext, eventArtworkState, selectedEventArtwork } from "../event-artwork-state";

const conf = {
  id: "event", name: "Getting AI Right", startDate: new Date("2026-10-14"),
  endDate: new Date("2026-10-14"), website: "https://example.org/register",
} as Conference;
const image = {
  id: "image", name: "Webinar artwork", source: "logo_composite", role: "anchor",
  fileUrl: "/public-objects/october.png", renderDirty: false,
} as ConferenceImage;
const reviewed = (source = image.source) => {
  const choice = { ...image, source };
  return { ...choice, artworkContext: eventArtworkContext(conf, choice) };
};

describe("event artwork evidence", () => {
  it("treats an old successful composite with no evidence as outdated, retaining its URL", () => {
    expect(eventArtworkState(conf, image)).toMatchObject({ renderDirty: true, fileUrl: image.fileUrl, reviewRequired: false });
  });

  it.each(["2026-12-02", "2026-12-09"])("invalidates rendered October artwork on rescheduling to %s", startDate => {
    const old = reviewed();
    expect(eventArtworkState(conf, old).renderDirty).toBe(false);
    expect(eventArtworkState({ ...conf, startDate: new Date(startDate) }, old))
      .toMatchObject({ renderDirty: true, fileUrl: old.fileUrl });
  });

  it.each(["name", "location", "website", "eventHashtag", "eventLogoFileUrl"] as const)(
    "invalidates composites when render-relevant event field %s changes", field => {
      expect(eventArtworkState({ ...conf, [field]: "changed" }, reviewed()).renderDirty).toBe(true);
    });

  it("does not mark composites outdated for cadence or unrelated copy settings", () => {
    expect(eventArtworkState({ ...conf, postsPerDay: 8, thematicBrief: "New copy", selectedImageIds: ["another"] }, reviewed()).renderDirty).toBe(false);
  });

  it("normalizes dates so import strings and database dates have identical evidence", () => {
    expect(eventArtworkContext({ ...conf, startDate: conf.startDate!.toISOString() } as any, image))
      .toBe(eventArtworkContext(conf, image));
  });

  it("requires manual review of unknown uploads and re-review after rescheduling, without changing pixels", () => {
    const upload = { ...image, source: "uploaded" };
    expect(eventArtworkState(conf, upload)).toMatchObject({ reviewRequired: true, renderDirty: false, fileUrl: image.fileUrl });
    const checked = reviewed("uploaded");
    expect(eventArtworkState(conf, checked).reviewRequired).toBe(false);
    expect(eventArtworkState({ ...conf, startDate: new Date("2026-12-09") }, checked))
      .toMatchObject({ reviewRequired: true, renderDirty: false, fileUrl: image.fileUrl });
    expect(eventArtworkState(conf, { ...checked, fileUrl: "/public-objects/replacement.png" }).reviewRequired).toBe(true);
  });

  it("invalidates session artwork for imported speaker, date, room or session title changes", () => {
    const session = { id: "session", title: "AI", sessionStart: new Date("2026-10-14T10:00Z") } as ConferenceSession;
    const artwork = { ...image, role: "session", sessionId: session.id };
    artwork.artworkContext = eventArtworkContext(conf, artwork, session);
    for (const patch of [{ title: "New title" }, { speaker: "New speaker" }, { room: "Online" }, { sessionStart: new Date("2026-12-09T10:00Z") }, { status: "deleted" }]) {
      expect(eventArtworkState(conf, artwork, { ...session, ...patch }).renderDirty).toBe(true);
    }
  });

  it("never clears a failed render just because its input facts match", () => {
    expect(eventArtworkState(conf, { ...reviewed(), renderDirty: true, renderError: "failed" }))
      .toMatchObject({ renderDirty: true, renderError: "failed", fileUrl: image.fileUrl });
  });
});

describe("explicit image selection", () => {
  const images = [image, { ...image, id: "corrected", fileUrl: "/public-objects/december9.png" }];
  it("chooses by exact IDs, never repeated names or old creation order", () => {
    expect(selectedEventArtwork(images, ["corrected"])).toEqual([images[1]]);
    expect(images).toHaveLength(2);
  });
  it.each([null, [], ["missing"], ["image", "image"], [17]])("rejects empty, unavailable or ambiguous scope %j", ids => {
    expect(() => selectedEventArtwork(images, ids)).toThrow();
  });
  it("rejects a session-only selection instead of inventing an unpreviewed anchor", () => {
    expect(() => selectedEventArtwork([{ ...image, role: "session" }], ["image"])).toThrow("main event image");
  });
});

describe("reviewed draft artwork repair boundary", () => {
  it.each(["draft", "approved"])("allows a genuinely unscheduled unattempted %s", status => {
    expect(canReplaceEventArtwork({ status, publishAttemptCount: 0 })).toBe(true);
  });
  it.each(["exported", "published", "posted", "scheduled", "publish_failed", "deleted", "rejected"])(
    "protects %s history", status => expect(canReplaceEventArtwork({ status })).toBe(false));
  it.each([
    { scheduledDate: new Date() }, { publishedAt: new Date() }, { exportedAt: new Date() },
    { publishClaimToken: "claimed" }, { publishAttemptCount: 1 }, { deliveryMode: "csv" },
  ])("protects an approved post with %j", delivery => {
    expect(canReplaceEventArtwork({ status: "approved", ...delivery })).toBe(false);
  });
});
