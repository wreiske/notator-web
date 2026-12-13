import { searchIndex } from "@/lib/site/discovery";

export const dynamic = "force-static";
export function GET() {
  return Response.json(searchIndex());
}
