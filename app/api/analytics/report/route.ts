import { z } from "zod";
import { getAnalyticsReport, type ReportDays } from "@/lib/server/analytics";
import { apiError } from "@/lib/server/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const daysSchema = z.enum(["7", "30", "90"]).default("30");

export async function GET(request: Request) {
  try {
    const days = Number(daysSchema.parse(new URL(request.url).searchParams.get("days") || undefined)) as ReportDays;
    const report = await getAnalyticsReport(days);
    return Response.json(report, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
