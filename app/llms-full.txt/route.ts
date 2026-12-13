import { fullDocs } from "@/lib/site/discovery";

export const dynamic = "force-static";
export function GET() {
  return new Response(fullDocs(), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
