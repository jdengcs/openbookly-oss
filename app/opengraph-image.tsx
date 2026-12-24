import { ImageResponse } from "next/og";
import { SITE_HOST } from "@/lib/site";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const alt = "Openbookly — Find local businesses. Ask away.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  const mark = await readFile(join(process.cwd(), "public/brand/openbookly-mark.svg"));
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#fffefa", color: "#2b322f", padding: "58px 70px", fontFamily: "sans-serif" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        {/* ImageResponse renders image data itself; Next Image needs a browser. */}
        <img src={`data:image/svg+xml;base64,${mark.toString("base64")}`} width={54} height={64} alt="" />
        <span style={{ fontSize: 40, fontWeight: 700, letterSpacing: -1.6 }}>Openbookly</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", marginTop: 62, fontSize: 76, lineHeight: 1.08, letterSpacing: -3, fontWeight: 700 }}>
        <span>Find local businesses.</span><span style={{ color: "#c75536" }}>Ask away.</span>
      </div>
      <div style={{ display: "flex", marginTop: 26, fontSize: 26, color: "#606b60" }}>Explore the map. Get answers with AI. No sign-in required.</div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: "auto", borderTop: "1px solid #dedfd4", paddingTop: 22, fontSize: 21, color: "#606b60" }}><span>A little local knowledge goes a long way.</span><span>{SITE_HOST}</span></div>
    </div>,
    size,
  );
}
