import type { APIRoute, GetStaticPaths, InferGetStaticPropsType } from "astro";
import { listInlineImageVariants } from "@/utils/inlineImageVariants";

export const getStaticPaths = (async () => {
  const variants = await listInlineImageVariants();
  return variants.map(({ asset, bytes }) => ({
    params: { asset },
    props: { bytes },
  }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => {
  const { bytes } = props as InferGetStaticPropsType<typeof getStaticPaths>;
  return new Response(Uint8Array.from(bytes), {
    headers: { "Content-Type": "image/webp" },
  });
};
