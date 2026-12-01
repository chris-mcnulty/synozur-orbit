import type { Express, Request, Response } from "express";
import { isAssetLinkToken, isHostedFile, shareableLink } from "../services/outreach-collateral-core";
import { recordAssetOpen, resolveAssetLink } from "../services/outreach-asset-links-service";
import { isLikelyBot } from "../services/marketing-links-helpers";
import { ObjectNotFoundError, ObjectStorageService } from "../replit_integrations/object_storage/objectStorage";

/**
 * The public base URL for links in drafts, from the request (so it matches the
 * environment the seller is using), else PUBLIC_APP_URL.
 */
export function requestPublicBaseUrl(req: Request): string | undefined {
  const host = req.get("host") || process.env.PUBLIC_APP_URL?.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return host ? `${req.protocol || "https"}://${host}` : undefined;
}

const notAvailable = (res: Response) => res.status(404).type("text/plain").send("This link is no longer available.");

/** A filename for Content-Disposition: the asset title, safe for headers. */
function downloadName(title: string, fileUrl: string) {
  const ext = fileUrl.match(/\.([a-z0-9]{1,5})$/i)?.[1];
  const base = title.replace(/[^\w .()-]+/g, "").trim().slice(0, 80) || "document";
  return ext && !base.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${base}.${ext}` : base;
}

/**
 * GET /d/:token — a person's own link to a collateral-pack asset. Public: the
 * unguessable token is the only credential. Redirects to the asset's web
 * address, or streams its uploaded file (so unpublished papers can be sent
 * without making them public). Opens are counted, bots and link previews
 * excluded; counting never delays or breaks the link.
 */
export function registerOutreachAssetLinkRoutes(app: Express, storage = new ObjectStorageService()) {
  app.get("/d/:token", async (req: Request, res: Response) => {
    const token = req.params.token;
    if (!isAssetLinkToken(token)) return notAvailable(res);
    try {
      const resolved = await resolveAssetLink(token);
      const asset = resolved?.asset;
      if (!resolved || !asset || asset.status === "archived") return notAvailable(res);

      const isBot = req.method === "HEAD" || isLikelyBot(req.headers["user-agent"] as string | undefined);
      if (!isBot) {
        recordAssetOpen(resolved).catch((err) => console.warn("[outreach-asset-link] open not recorded:", err?.message));
      }

      const url = shareableLink(asset.url);
      if (url) return res.redirect(302, url);
      if (isHostedFile(asset.fileUrl)) {
        const file = await storage.getObjectEntityFile(asset.fileUrl!);
        res.set({
          "Content-Disposition": `inline; filename="${downloadName(asset.title, asset.fileUrl!)}"`,
          "X-Robots-Tag": "noindex, nofollow",
          "Referrer-Policy": "no-referrer",
        });
        return storage.downloadObject(file, res, 300);
      }
      return notAvailable(res);
    } catch (err: any) {
      if (err instanceof ObjectNotFoundError) return notAvailable(res);
      console.error("[outreach-asset-link] failed:", err?.message);
      res.status(500).type("text/plain").send("This link couldn't be opened. Please try again.");
    }
  });
}
