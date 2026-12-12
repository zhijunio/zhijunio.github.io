import type { APIRoute, GetStaticPaths, InferGetStaticPropsType } from "astro";
import sharp from "sharp";
import { getPostCoverInfo } from "@/utils/postCoverInfo";
import { getPosts, resolveBlogImageRef, sortPosts } from "@/utils/postUtils";

export const getStaticPaths = (async () => {
  const posts = sortPosts(await getPosts());
  const paths = await Promise.all(
    posts.map(async ({ data }) => {
      const slug = data.slug.trim();
      const ref = resolveBlogImageRef(data.cover, slug);
      const cover = ref ? await getPostCoverInfo(ref, slug) : undefined;
      return (
        cover?.variants.map(({ asset, width }) => ({
          params: { slug, asset },
          props: { file: cover.file, width },
        })) ?? []
      );
    })
  );
  return paths.flat();
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const { file, width } = props as InferGetStaticPropsType<
    typeof getStaticPaths
  >;
  const bytes = await sharp(file)
    .autoOrient()
    .resize({ width })
    .webp({ quality: 80 })
    .toBuffer();
  return new Response(Uint8Array.from(bytes), {
    headers: { "Content-Type": "image/webp" },
  });
};
