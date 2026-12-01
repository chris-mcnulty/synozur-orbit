/**
 * Reusable email content blocks (heading, image gallery, featured items).
 *
 * Blocks are stored as structure + asset references on a saved email's
 * `sections` config (and on named block templates). They are rendered by the
 * deterministic server-side sections renderer — never by the AI — and re-read
 * their referenced assets at send/export time so the output stays current.
 */
import { z } from "zod";

export const EMAIL_BLOCK_TYPES = ["heading", "gallery", "featured"] as const;
export type EmailBlockType = (typeof EMAIL_BLOCK_TYPES)[number];

export const MAX_EMAIL_BLOCKS = 12;
export const MAX_GALLERY_IMAGES = 6;
export const MAX_FEATURED_ITEMS = 12;

const optionalHttpUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }, "Links must be absolute http(s) URLs")
  .transform((value) => value || null)
  .nullable()
  .optional();

const optionalText = (max: number) =>
  z.string().trim().max(max).transform((value) => value || null).nullable().optional();

const blockId = z.string().trim().min(1).max(64);
const assetId = z.string().trim().min(1).max(64);

export const headingBlockSchema = z.object({
  id: blockId,
  type: z.literal("heading"),
  text: z.string().trim().min(1, "Heading text is required").max(160),
  intro: optionalText(400),
});

export const galleryImageSchema = z.object({
  brandAssetId: assetId,
  caption: optionalText(160),
  linkUrl: optionalHttpUrl,
});

export const galleryBlockSchema = z.object({
  id: blockId,
  type: z.literal("gallery"),
  title: optionalText(160),
  columns: z.union([z.literal(2), z.literal(3)]).default(3),
  images: z.array(galleryImageSchema).min(1, "Add at least one image").max(MAX_GALLERY_IMAGES),
});

export const featuredItemSchema = z.object({
  contentAssetId: assetId,
  title: optionalText(160),
  description: optionalText(600),
  imageBrandAssetId: assetId.nullable().optional(),
  buttonLabel: optionalText(40),
});

export const featuredBlockSchema = z.object({
  id: blockId,
  type: z.literal("featured"),
  title: optionalText(160),
  layout: z.enum(["list", "grid"]).default("list"),
  items: z.array(featuredItemSchema).min(1, "Pick at least one asset").max(MAX_FEATURED_ITEMS),
});

export const emailBlockSchema = z.discriminatedUnion("type", [
  headingBlockSchema,
  galleryBlockSchema,
  featuredBlockSchema,
]);
export const emailBlocksSchema = z.array(emailBlockSchema).max(MAX_EMAIL_BLOCKS);

export type HeadingBlock = z.infer<typeof headingBlockSchema>;
export type GalleryImage = z.infer<typeof galleryImageSchema>;
export type GalleryBlock = z.infer<typeof galleryBlockSchema>;
export type FeaturedItem = z.infer<typeof featuredItemSchema>;
export type FeaturedBlock = z.infer<typeof featuredBlockSchema>;
export type EmailBlock = z.infer<typeof emailBlockSchema>;

export const emailBlockTemplateInputSchema = z.object({
  name: z.string().trim().min(1, "Template name is required").max(80),
  blocks: emailBlocksSchema.min(1, "A template needs at least one block"),
});
/** Overwrites an existing template's blocks; the name is unchanged. */
export const emailBlockTemplateBlocksSchema = z.object({
  blocks: emailBlocksSchema.min(1, "A template needs at least one block"),
});
export const emailBlockTemplateRenameSchema = z.object({
  name: z.string().trim().min(1, "Template name is required").max(80),
});

const STORE_PATH = /\/(store|shop|products?)(\/|$)/i;

/** Sensible default button label for a featured Digital/Web Asset. */
export function defaultFeaturedButtonLabel(asset: { assetType?: string | null; url?: string | null }): string {
  const url = asset.url ?? "";
  let path = "";
  try { path = url ? new URL(url).pathname : ""; } catch { path = ""; }
  if (STORE_PATH.test(path)) return "Shop now";
  switch (asset.assetType) {
    case "workshop": return "Register";
    case "blog_post": return "Read more";
    case "video": return "Watch now";
    case "whitepaper": return "Download";
    case "case_study": return "Read the story";
    default: return "Learn more";
  }
}

/** Give every block in a copied/inserted template a fresh id. */
export function cloneBlocksWithNewIds(blocks: EmailBlock[], makeId: () => string): EmailBlock[] {
  return blocks.map((block) => ({ ...structuredClone(block), id: makeId() }));
}
