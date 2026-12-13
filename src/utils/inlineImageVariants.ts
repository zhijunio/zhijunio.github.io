import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import sharp from "sharp";
import { CDN_ORIGIN } from "../config";

const directory = resolve("public/images");
const cdn = new URL(CDN_ORIGIN);
const widths = [384, 768, 1024] as const;
const minimumSourceBytes = 48 * 1024;
const quality = 84;
const recipe = "body-webp-q84-auto-orient-v1";

type Variant = { asset: string; width: number; bytes: Uint8Array };
type ImageInfo = {
  width: number;
  height: number;
  variants: Variant[];
};

const pending = new Map<string, Promise<ImageInfo | undefined>>();

async function prepare(file: string): Promise<ImageInfo | undefined> {
  try {
    const realFile = await realpath(file);
    if (!realFile.startsWith(directory + sep)) return;
    if ((await stat(realFile)).size < minimumSourceBytes) return;
    const input = await readFile(realFile);
    const metadata = await sharp(input).metadata();
    const { width, height } = metadata.autoOrient ?? metadata;
    if (
      !width ||
      !height ||
      metadata.format !== "webp" ||
      (metadata.pages ?? 1) > 1
    )
      return;

    const variants: Variant[] = [];
    const digest = createHash("sha256")
      .update(input)
      .update(recipe)
      .digest("hex")
      .slice(0, 20);

    for (const candidate of widths) {
      if (candidate >= width) continue;
      const bytes = await sharp(input)
        .autoOrient()
        .resize({ width: candidate })
        .webp({ quality })
        .toBuffer();
      if (
        bytes.length > input.length * 0.85 ||
        input.length - bytes.length < 8 * 1024
      )
        continue;
      // Keep path and width stable until the input or encoding recipe changes.
      variants.push({
        asset: digest + "-" + candidate,
        width: candidate,
        bytes,
      });
    }
    if (variants.length) return { width, height, variants };
  } catch {
    // Missing local originals or unsupported inputs keep their published URL.
  }
}

function getForFile(file: string): Promise<ImageInfo | undefined> {
  let info = pending.get(file);
  if (!info) {
    info = prepare(file);
    pending.set(file, info);
  }
  return info;
}

export async function getInlineImageInfo(src: string) {
  const local = src.startsWith("/images/");
  if (!local && !src.startsWith(cdn.origin + "/images/")) return;
  try {
    const url = new URL(src, cdn);
    if (url.origin !== cdn.origin || url.search || url.hash) return;
    const path = decodeURIComponent(url.pathname);
    if (!path.startsWith("/images/") || !path.toLowerCase().endsWith(".webp"))
      return;
    const file = resolve(directory, path.slice("/images/".length));
    if (!file.startsWith(directory + sep)) return;

    const info = await getForFile(file);
    if (!info) return;
    return {
      ...info,
      original: local ? url.pathname : url.href,
    };
  } catch {
    return;
  }
}

// Astro stores rendered Markdown, including the fingerprinted paths in srcset.
export async function getInlineImageRevision() {
  const hash = createHash("sha256").update(recipe);
  const files = (await readdir(directory, { recursive: true })).sort();
  for (const path of files) {
    if (!path.toLowerCase().endsWith(".webp")) continue;
    const file = await realpath(resolve(directory, path));
    if (!file.startsWith(directory + sep)) continue;
    const info = await stat(file);
    if (!info.isFile() || info.size < minimumSourceBytes) continue;
    hash.update(JSON.stringify(path)).update(await readFile(file));
  }
  return hash.digest("hex");
}

export async function listInlineImageVariants() {
  const assets = new Map<string, Variant>();
  for (const path of await readdir(directory, { recursive: true })) {
    if (!path.toLowerCase().endsWith(".webp")) continue;
    const info = await getForFile(resolve(directory, path));
    for (const variant of info?.variants ?? [])
      assets.set(variant.asset, variant);
  }
  return [...assets.values()];
}

export const inlineImageSizes =
  "(max-width: 768px) calc(100vw - 2rem), (max-width: 960px) calc(100vw - 3rem), 912px";

export function inlineImageVariantHref(asset: string) {
  return "/media/inline/" + asset + ".webp";
}
