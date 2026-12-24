import { serveExport } from "@/lib/exports";

export const revalidate = false;

export function GET() {
  return serveExport("/llms-full.txt");
}
