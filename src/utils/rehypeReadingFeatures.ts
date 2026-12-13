import { SITE } from "../config";

type Node = {
  type: string;
  tagName?: string;
  value?: string;
  children?: Node[];
  properties?: Record<string, unknown>;
};

type MarkdownFile = {
  data: {
    astro?: { frontmatter?: Record<string, unknown> };
  };
};

const siteHost = new URL(SITE.website).hostname;

function hasClass(node: Node, name: string) {
  const names = node.properties?.className ?? node.properties?.class;
  return Array.isArray(names)
    ? names.includes(name)
    : typeof names === "string" && names.split(/\s+/).includes(name);
}

function largestRow(table: Node): number {
  if (table.tagName === "tr") {
    return (table.children ?? [])
      .filter(cell => cell.tagName === "td" || cell.tagName === "th")
      .reduce(
        (width, cell) => width + (Number(cell.properties?.colSpan) || 1),
        0
      );
  }
  return Math.max(0, ...(table.children ?? []).map(largestRow));
}

export function rehypeReadingFeatures() {
  return (tree: Node, file: MarkdownFile) => {
    const features = { code: false, mermaid: false, images: false };

    function visit(node: Node): Node {
      // The Markdown Mermaid plugin emits a raw pre before Astro parses inline HTML.
      if (
        node.type === "raw" &&
        node.value?.startsWith('<pre class="mermaid">')
      ) {
        features.mermaid = true;
      }
      if (node.type === "element") {
        if (node.tagName === "img") features.images = true;
        if (node.tagName === "pre") {
          if (hasClass(node, "mermaid")) features.mermaid = true;
          if (hasClass(node, "astro-code")) features.code = true;
        }
        if (node.tagName === "a" && typeof node.properties?.href === "string") {
          try {
            const url = new URL(node.properties.href, SITE.website);
            if (
              (url.protocol === "https:" || url.protocol === "http:") &&
              url.hostname === siteHost &&
              node.properties.target === "_blank"
            )
              delete node.properties.target;
          } catch {
            // An unparseable authored link is not rewritten.
          }
        }
      }
      if (node.children) node.children = node.children.map(visit);

      if (hasClass(node, "responsive-table")) {
        const table = node.children?.find(child => child.tagName === "table");
        if (table && largestRow(table) >= 5) {
          node.properties = {
            ...node.properties,
            dataWideTable: true,
            tabIndex: 0,
            role: "region",
            ariaLabel: "数据表，窄屏可横向滚动",
          };

          return {
            type: "element",
            tagName: "div",
            properties: { className: ["wide-table-group"] },
            children: [
              {
                type: "element",
                tagName: "p",
                properties: {
                  className: ["wide-table-hint"],
                  ariaHidden: "true",
                  dataPagefindIgnore: "all",
                },
                children: [{ type: "text", value: "表格可横向滑动 →" }],
              },
              node,
            ],
          };
        }
      }
      return node;
    }

    visit(tree);
    const frontmatter = ((file.data.astro ??= {}).frontmatter ??= {});
    frontmatter.readingFeatures = features;
  };
}
