"use client";

import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_MOUSE_UX, type MouseUxState } from "@/lib/notator/mouse-ux";

const MouseUxContext = createContext<MouseUxState>(DEFAULT_MOUSE_UX);

export function MouseUxProvider({
  value,
  children,
}: {
  value: MouseUxState;
  children: ReactNode;
}) {
  return (
    <MouseUxContext.Provider value={value}>{children}</MouseUxContext.Provider>
  );
}

export function useMouseUx(): MouseUxState {
  return useContext(MouseUxContext);
}
