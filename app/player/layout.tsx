import type { ReactNode } from "react";
import { meta } from "@/lib/site/meta";

export const metadata = meta("/player");

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
