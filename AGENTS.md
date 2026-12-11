# ZhiJun Blog

本仓库维护部署到 `https://blog.zhijun.io` 的中文静态博客。回复用户时使用简洁中文。

## 开发方式

- 先检查相关组件、工具和配置，再沿用现有结构完成修改。
- 控制构建范围。优先运行与改动相关的检查，使用 `pnpm exec astro check` 检查 Astro 与 TypeScript。
- 页面模板、路由或构建输出有改动时运行 `pnpm build`。完整 CI 命令为 `pnpm run ci`。
- 编辑文章时保留作者原有内容和语气，只修改用户要求的部分。
- 不把草稿、提示词、生成记录或临时脚本放进文章集合。

## 项目结构与运行方式

- 项目使用 Astro、TypeScript、pnpm 和静态站点生成。Astro 配置未启用服务端 adapter。
- 页面位于 `src/pages/`，全站 HTML 模板位于 `src/layouts/Layout.astro`，文章模板位于 `src/layouts/PostDetails.astro`。
- 文章 Markdown 位于 `content/posts/`，按 `ai`、`java`、`iot`、`ops`、`arch`、`notes` 子目录整理。
- 关于页 Markdown 位于 `content/pages/`。公开页面由 Astro 在构建时生成。
- 图片源文件位于 `public/images/{slug}/`。生产环境图片使用 `https://cos.zhijun.io/images/`。
- 内容使用 `src/content.config.ts` 中的 schema 校验。文章需要 `title`、`date`、`slug` 和受控 `category`。文章可设置 `description`、`updated`、`draft`、`cover` 和 `tags`。

## 文章与路由

- 文章 URL 使用 `/posts/{slug}`。文章 slug 来自 frontmatter，不由文件名决定。
- 文章分类由 frontmatter 的 `category` 决定，并与文章所在子目录一致。
- 只发布非草稿且发布时间已到的文章。未来发布时间保留在内容集合中，不显示在公开文章列表。
- 标签使用文章 frontmatter 的 `tags`。分类和标签索引及详情页位于 `/categories`、`/categories/{category}`、`/tags` 和 `/tags/{tag}`。
- 首页显示文章列表。向下滚动时，浏览器加载构建时生成的 `/feed/{page}.json`。
- 动态页面使用构建时读取的 `public/data/` 数据，并按需加载 `/activity/feed/{type}/{page}.json`。
- RSS、sitemap 和 robots 文件由 `src/pages/` 下的 Astro 路由生成。

## 图片处理与发布

- 文章封面通过 frontmatter 的 `cover` 指定，路径相对于 `public/images/{slug}/`。不要新增 `banner` 字段。
- 文章正文图片放在对应 slug 的图片目录。正文可使用目录内相对文件名，例如 `![说明](01.webp)`。转换已有图片时保留原有 URL 结构，只更新扩展名。
- 封面和正文插图优先使用 WebP。通用站点资源如 favicon 和 Open Graph 图片仍按现有格式与路径维护。
- 使用 `node scripts/convert-to-webp.mjs public/images/{slug} --keep` 转换指定文章目录中的 PNG、JPG 和 JPEG。脚本会按需将图片最长边缩至 1920 像素，并输出同名 WebP。确认转换结果和引用后再移出源文件。
- 使用 `rclone copy public/images/{slug} r2:cos/images/{slug} --include '*.webp' --max-depth 1` 上传指定文章目录中的 WebP。
- 使用 `rclone check public/images/{slug} r2:cos/images/{slug} --download --one-way --include '*.webp' --max-depth 1` 校验上传内容。发布前检查 CDN 图片 URL 返回 HTTP `200` 和 `image/webp`。
- `pnpm images:publish` 会转换整个图片目录，再用 `rclone sync` 同步 favicon、OG 图片和全部图片目录。运行前确认该命令的全目录影响符合当前任务。
- 生产构建默认删除 `dist/images`，因为生产图片由 CDN 提供。需要保留本地图片构建产物时设置 `PRUNE_DIST_IMAGES=false`。

## 按需加载与全站功能

- 正文含封面或内嵌图片时加载 Photosuite。作用范围为 `#article`。
- 正文含 Mermaid 代码块时加载 Mermaid。
- 正文含围栏代码块时加载复制按钮。
- 列表页不加载文章正文专用的 Photosuite、Mermaid 和代码复制脚本。
- 全站布局提供 A7s 统计、年进度条、回到顶部、RSS 发现、Open Graph 与 JSON-LD 元数据。
- A7s 浏览器脚本位于全站布局的 `<head>`。本站使用静态输出，没有接收每次页面请求的服务端中间件。

## 视觉与内容约定

- 延续现有简洁布局、CSS 变量、组件和页面导航。不要恢复已移除的页脚、目录、相关文章、分享按钮、文章上下篇导航、站内搜索、主题切换或 Giscus，除非用户明确要求。
- 保留年进度条。
- 文章封面使用 WebP，文件放在 `public/images/{slug}/`。
- 生图过程记录放在 `.baoyu-skills/.../artifacts/` 或其他非文章内容目录。文章只引用最终资源。
