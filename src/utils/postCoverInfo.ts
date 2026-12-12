import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import sharp from "sharp";

const imagesDirectory = resolve("public/images");
const candidateWidths = [390, 780, 1200] as const;
const variantRecipe = "webp-q80-auto-orient-v1";

/** Resolve local cover size and a cache-safe series of responsive image URLs. */
export async function getPostCoverInfo(coverPath: string, slug: string) {
  if (!coverPath.startsWith("/images/")) return;

  const file = resolve(imagesDirectory, coverPath.slice("/images/".length));
  if (!file.startsWith(imagesDirectory + sep)) return;

  try {
    const input = await readFile(file);
    const { autoOrient, width, height } = await sharp(input).metadata();
    const size =
      autoOrient ?? (width && height ? { width, height } : undefined);
    if (!size) return;

    // The digest changes when either the source or the encoding recipe changes.
    const digest = createHash("sha256")
      .update(input)
      .update(variantRecipe)
      .digest("hex")
      .slice(0, 16);
    const variants = candidateWidths
      .filter(w => w < size.width)
      .map(width => {
        const asset = `${digest}-${width}`;
        return {
          width,
          asset,
          href: `/media/covers/${encodeURIComponent(slug)}/${asset}.webp`,
        };
      });
    return { file, size, variants };
  } catch {
    // An externally published cover may not have a local source.
    return;
  }
}
