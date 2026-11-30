import { createHash } from "crypto";
import type { Conference, ConferenceImage, ConferenceSession } from "@shared/schema";

/** Versioned evidence of the event/session details used to render or review bytes.
 * Unknown legacy renders deliberately require a new render; timestamps cannot
 * prove which event date was printed in an existing file.
 */
export function eventArtworkContext(
  conf: Conference, image: ConferenceImage, session?: ConferenceSession | null,
): string {
  if (!image.sessionId) session = null;
  const date = (value: unknown) => value ? new Date(value as string).toISOString() : null;
  return createHash("sha256").update(JSON.stringify([
    1, conf.name, conf.startDate && date(conf.startDate), conf.endDate && date(conf.endDate),
    conf.location, conf.website, conf.eventHashtag, conf.eventLogoFileUrl,
    image.source, image.role, image.templateAssetId, image.backgroundId, image.sourceImageId,
    image.overlayHeadline, image.overlaySupportingText, image.sourceRequired,
    image.source === "uploaded" ? image.fileUrl : null,
    session ? [session.id, session.status, session.title, session.speaker, session.speakers,
      session.room, date(session.sessionStart), date(session.sessionEnd)] : null,
  ])).digest("hex");
}

export function eventArtworkState(conf: Conference, image: ConferenceImage, session?: ConferenceSession | null) {
  const contextToken = eventArtworkContext(conf, image, session);
  const unknownOrChanged = image.artworkContext !== contextToken;
  return {
    ...image, contextToken,
    renderDirty: image.renderDirty || (image.source !== "uploaded" && unknownOrChanged),
    reviewRequired: image.source === "uploaded" && unknownOrChanged,
  };
}

export function selectedEventArtwork<T extends { id: string; role: string }>(images: T[], ids: unknown): T[] {
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string") ||
      new Set(ids).size !== ids.length) throw new Error("Select the exact event artwork to use before generating.");
  const selected = ids.map(id => images.find(image => image.id === id));
  if (selected.some(image => !image)) throw new Error("A selected image is no longer active in this event. Review the artwork selection.");
  if (!selected.some(image => image!.role === "anchor")) throw new Error("Select at least one main event image.");
  return selected as T[];
}

export function canReplaceEventArtwork(post: {
  status: string; scheduledDate?: unknown; publishedAt?: unknown; exportedAt?: unknown;
  publishClaimToken?: unknown; publishAttemptCount?: number | null;
  deliveryMode?: string | null;
}) {
  return ["draft", "approved"].includes(post.status) && !post.scheduledDate &&
    !post.publishedAt && !post.exportedAt && !post.publishClaimToken && !post.publishAttemptCount &&
    post.deliveryMode !== "csv";
}
