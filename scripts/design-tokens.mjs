import { readFile, writeFile } from "node:fs/promises";

const input = new URL("../src/styles/blog.tokens.json", import.meta.url);
const output = new URL("../src/styles/tokens.css", import.meta.url);
const tokens = JSON.parse(await readFile(input, "utf8"));
const aliases = new Map();

function collect(group, path = [], inheritedType) {
  const type = group.$type ?? inheritedType;
  for (const [key, node] of Object.entries(group)) {
    if (key.startsWith("$")) continue;
    if (!/^[a-z][a-z0-9-]*$|^[0-9]+[a-z]+$/.test(key)) {
      throw new Error(`Invalid CSS token segment: ${key}`);
    }
    const parts = [...path, key];
    if (Object.hasOwn(node, "$value")) {
      aliases.set(parts.join("."), {
        name: `--blog-${parts.join("-")}`,
        type: node.$type ?? type,
        value: node.$value,
      });
    } else collect(node, parts, type);
  }
}
collect(tokens);

function cssValue({ type, value }) {
  const alias = typeof value === "string" && /^\{([^{}]+)\}$/.exec(value);
  if (alias) {
    const target = aliases.get(alias[1]);
    if (!target || target.type !== type)
      throw new Error(`Invalid alias: ${value}`);
    return `var(${target.name})`;
  }
  switch (type) {
    case "color": {
      if (value.colorSpace !== "srgb" || value.components.length !== 3) {
        throw new Error("This stylesheet generator only supports sRGB colors.");
      }
      const rgb = value.components.map(channel => Math.round(channel * 255));
      const alpha = value.alpha ?? 1;
      return alpha === 1
        ? `#${rgb.map(channel => channel.toString(16).padStart(2, "0")).join("")}`
        : `rgb(${rgb.join(" ")} / ${alpha})`;
    }
    case "dimension":
      return `${value.value}${value.unit}`;
    case "fontFamily":
      return [value]
        .flat()
        .map(font => (/\s/.test(font) ? JSON.stringify(font) : font))
        .join(", ");
    case "number":
      return String(value);
    default:
      throw new Error(`Unsupported token type: ${type}`);
  }
}

const css = [
  "/* Generated from blog.tokens.json. Run pnpm tokens:generate to update. */",
  ":root {",
  ...Array.from(
    aliases.values(),
    token => `  ${token.name}: ${cssValue(token)};`
  ),
  "}",
  "",
].join("\n");

if (process.argv.includes("--check")) {
  if (css !== (await readFile(output, "utf8"))) {
    console.error("Token CSS is out of date. Run pnpm tokens:generate.");
    process.exitCode = 1;
  }
} else {
  await writeFile(output, css);
}
