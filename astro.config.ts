import tailwindcss from "@tailwindcss/vite";
import { SITE } from "./src/config";
import {
  getImagesAssetBase,
  rehypeArticleContentImages,
  remarkBlogImages,
} from "./src/utils/blogImages";
import { getInlineImageRevision } from "./src/utils/inlineImageVariants";
import { rehypeReadingFeatures } from "./src/utils/rehypeReadingFeatures";
import { remarkMermaid } from "./src/utils/remarkMermaid";
import { remarkPlainShortCode } from "./src/utils/remarkPlainShortCode";
import { unified } from "@astrojs/markdown-remark";
import { defineConfig } from "astro/config";
import rehypeSlug from "rehype-slug";
// @ts-expect-error — rehype-wrap-all 无类型定义
import rehypeWrapAll from "rehype-wrap-all";
import rehypeExternalLinks from "rehype-external-links";
import { imageUrl as photosuiteImageUrl } from "photosuite";

// Keep GitHub Light hues, darkening only tokens below 4.5:1 on our code surface.
const readableCodeColors = new Map([
  ["#d73a49", "#b02332"],
  ["#22863a", "#17692d"],
  ["#6a737d", "#57606a"],
  ["#e36209", "#a24707"],
]);

const SHIKI_LANGS = [
  "bash",
  "shell",
  "java",
  "xml",
  "yaml",
  "json",
  "markdown",
  "sql",
  "text",
  "properties",
  "dockerfile",
  "toml",
  "nginx",
  "txt",
  "python",
  "groovy",
  "javascript",
  "powershell",
  "ini",
  "diff",
  "go",
  "http",
  "html",
  "console",
  "php",
  "jsx",
  "lua",
];

export default defineConfig({
  site: SITE.website,
  compressHTML: true,
  devToolbar: { enabled: false },
  markdown: {
    processor: unified({
      remarkPlugins: [
        remarkMermaid,
        remarkPlainShortCode,
        remarkBlogImages,
        [
          photosuiteImageUrl,
          { scope: "#article", imageBase: getImagesAssetBase(), exif: false },
        ],
      ],
      rehypePlugins: [
        rehypeSlug,
        [rehypeExternalLinks, { target: "_blank", rel: "noopener noreferrer" }],
        [rehypeWrapAll, { selector: "table", wrapper: "div.responsive-table" }],
        [
          rehypeArticleContentImages,
          { assetRevision: await getInlineImageRevision() },
        ],
        [rehypeReadingFeatures, { revision: 3 }],
      ],
    }),
    syntaxHighlight: "shiki",
    shikiConfig: {
      theme: "github-light",
      wrap: true,
      transformers: [
        {
          name: "blog-code-contrast",
          span(node) {
            const style = node.properties.style;
            if (typeof style !== "string") return;
            node.properties.style = style.replace(
              /(^|;)\s*color:\s*(#[0-9a-f]{6})(?=;|$)/gi,
              (entry, separator, color: string) => {
                const replacement = readableCodeColors.get(color.toLowerCase());
                return replacement ? `${separator}color:${replacement}` : entry;
              }
            );
          },
        },
      ],
      // @ts-expect-error — bundled 语言 id 列表，见 SHIKI_LANGS
      langs: SHIKI_LANGS,
    },
  },
  prefetch: false,
  trailingSlash: "ignore",
  build: { format: "file" },
  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: {
      exclude: ["photosuite/client", "@resvg/resvg-js"],
    },
  },
});
