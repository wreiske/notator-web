"use client";

import { AuthProvider } from "@/lib/auth/AuthContext";
import { ThemeProvider } from "./ui/ThemeSwitcher";
import type { ReactNode } from "react";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <AuthProvider>{children}</AuthProvider>
    </ThemeProvider>
  );
}
