import { resolve, sep } from "node:path";
import sharp from "sharp";

const imagesDirectory = resolve("public/images");

/** Read the intrinsic size of the local source behind a CDN cover. */
export async function getPostCoverSize(coverPath: string) {
  if (!coverPath.startsWith("/images/")) return;

  const file = resolve(imagesDirectory, coverPath.slice("/images/".length));
  if (!file.startsWith(imagesDirectory + sep)) return;

  try {
    const { autoOrient, width, height } = await sharp(file).metadata();
    return autoOrient ?? (width && height ? { width, height } : undefined);
  } catch {
    // An externally published cover may not have a local source.
    return;
  }
}
