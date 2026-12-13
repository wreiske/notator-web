import type { ReactNode } from "react";
import { privateMeta } from "@/lib/site/meta";

export const metadata = privateMeta("My files");

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
