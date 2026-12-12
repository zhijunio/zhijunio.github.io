# ZhiJun Blog

基于 **Astro 7** 的静态技术博客（中文），文章放在 `content/posts/`，路由统一为 `/posts/{slug}`。

## 技术栈

| 类别     | 技术                      |
| -------- | ------------------------- |
| 框架     | Astro 7.x                 |
| 样式     | Tailwind CSS 4 + 现有 CSS |
| 包管理   | pnpm                      |
| 语言     | TypeScript                |
| 构建输出 | 纯静态 SSG                |

## 样式

Tailwind 通过 Vite 接入，入口是 `src/styles/global.css`。新增界面优先使用 Tailwind 工具类；`src/styles/blog.tokens.json` 是配色、排版、间距与布局的单一来源，采用 [DTCG 2025.10](https://www.designtokens.org/tr/2025.10/format/)。修改 JSON 后运行 `pnpm tokens:generate` 生成 CSS，CI 会检查两者一致。`@theme inline` 将它们映射为 `bg-blog-accent`、`font-blog-sans`、`px-blog-gutter`、`max-w-blog-content` 等工具类，不重复写具体值。当前不启用 Preflight，文章正文、代码块等样式继续使用既有 CSS，避免迁移时改变显示效果。

## 目录结构

```
├── content/posts/            # 文章 Markdown
├── content/pages/about.md    # 关于页（`/about` 由 `[slug].astro` 生成）
├── src/components/HomeFeed.astro # 文章列表和翻页导航
├── src/pages/archive/[page].astro # 静态文章列表第 2 页起
├── src/styles/feed|post|chrome.css  # 列表/文章/顶栏样式（按需引入）
├── src/components|layouts|pages|utils/
├── public/images/         # 配图（生产走 CDN）
├── scripts/               # 构建辅助与校验
└── astro.config.ts
```

## 文章能力

- **Markdown + Shiki**（`SHIKI_LANGS` 裁剪）
- **文章大纲**：正文有至少 3 个二级或三级标题时显示；浏览器宽度至少 1440px 时显示在正文右侧留白，不改变正文宽度；窄屏可展开并跳转到对应小节
- **Mermaid**：正文含 ` ```mermaid ` 时按需加载
- **Photosuite**：正文含内联图时按需加载
- **代码复制**：正文含围栏代码时按需加载
- **站内搜索**：顶栏打开 `/search`；Pagefind 在构建时索引已发布文章，浏览器按需下载索引
- **全站**：年进度条、回到顶部、A7s 统计、RSS、sitemap、robots、OG/JSON-LD

列表页和关于页不加载 Mermaid / 复制 / Photosuite；首页显示第 1 页；第 2 页起为 `/archive/{page}`，使用普通链接翻页，不需要 JavaScript。

## Frontmatter（节选）

```yaml
title: "标题"
slug: "url-slug"
date: 2026-02-26 08:00:00+08:00
description: "可选"
draft: false
cover: "01.webp" # 相对 public/images/{slug}/
```

URL：`/{collection}/{slug}`（如 `/posts/my-slug`）。无全站 `/posts.html` 归档页。

## 常用命令

```bash
pnpm dev
pnpm build          # 构建、裁剪 dist/images 并生成搜索索引
pnpm exec astro preview # 在本地测试搜索（先运行 pnpm build）
pnpm ci             # lint + format + check + build（与 CI 一致）
pnpm images:publish # 本地 webp + 同步 R2
```

## 部署与 CDN

- 站点：`SITE.website`（见 `src/config.ts`）
- 图片：`cos.zhijun.io` / `siteImageHref`
- Cloudflare：`public/_redirects`、`_headers`

## CI

`.github/workflows/ci.yml`：push/PR 跑 `pnpm ci`；图片变更时可选 CDN 同步 job。
