import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

// All application icons and compatibility assets derive from this one vector.
const root = new URL("../", import.meta.url);
const mark = await readFile(new URL("public/brand/openbookly-mark.svg", root));
const icon = await sharp(mark, { density: 600 })
  .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png().toBuffer();
await writeFile(new URL("app/icon.png", root), icon);
await writeFile(new URL("public/brand/openbookly-mark.png", root), icon);
await writeFile(new URL("public/openbookly logo.png", root), icon);
await writeFile(new URL("public/mark.svg", root), mark);
await sharp(mark, { density: 600 })
  .resize(152, 152, { fit: "contain", background: "#FFFEFA" })
  .extend({ top: 14, bottom: 14, left: 14, right: 14, background: "#FFFEFA" })
  .png().toFile(fileURLToPath(new URL("app/apple-icon.png", root)));
console.log("Exported Openbookly browser, home-screen, and compatibility icons from the canonical SVG.");
