import { healthReport } from "@/lib/health";

// The running server has to answer, not a prerendered file: a deployment is
// healthy when this process responds.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(healthReport(), {
    headers: { "Cache-Control": "no-store" },
  });
}
