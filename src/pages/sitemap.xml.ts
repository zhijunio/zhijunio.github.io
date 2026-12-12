import type { APIRoute } from "astro";
import { SITE } from "@/config";
import { escapeXml } from "@/utils/escapeXml";
import {
  getFeedTotalPages,
  getPosts,
  getPostUrl,
  postModifiedIso,
  sortPosts,
} from "@/utils/postUtils";

export const GET: APIRoute = async () => {
  const posts = sortPosts(await getPosts());
  const urls: { path: string; lastmod?: string }[] = [
    { path: "/" },
    { path: "/about" },
    ...Array.from(
      { length: getFeedTotalPages(posts.length) - 1 },
      (_, index) => ({
        path: `/archive/${index + 2}`,
      })
    ),
    ...posts.map(post => ({
      path: getPostUrl(post.data.slug),
      lastmod: postModifiedIso(post),
    })),
  ];

  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    ({ path, lastmod }) => `  <url>
    <loc>${escapeXml(new URL(path, SITE.website).toString())}</loc>${
      lastmod
        ? `
    <lastmod>${lastmod}</lastmod>`
        : ""
    }
  </url>`
  )
  .join("\n")}
</urlset>`;

  return new Response(body, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
};
