"use client";

import { useTheme } from "@/components/ui/ThemeSwitcher";

// Canvas2D doesn't resolve CSS custom properties. Keep the palettes stable so
// playback updates move the cursor without repainting the full note grid.
const palettes = {
  light: {
    bg: "#ffffff",
    panel: "#f3f6fb",
    key: "#e1e9f6",
    blackKey: "#b2bfd6",
    blackLane: "#edf2fa",
    label: "#405471",
    grid: "#bdcde2",
    subgrid: "#dce5f1",
    bar: "#8eabce",
    accent: "#285dc2",
    active: "#00667d",
    otherTrack: "#7396d876",
    selection: "#ffcc6d",
    selectionEdge: "#844509",
    loop: "#076a4b",
    playhead: "#cb193d",
  },
  dark: {
    bg: "#0c1322",
    panel: "#101c30",
    key: "#263c60",
    blackKey: "#0b1220",
    blackLane: "#080e19",
    label: "#bdcce4",
    grid: "#31435f",
    subgrid: "#21314d",
    bar: "#4b6992",
    accent: "#88afff",
    active: "#67d9f1",
    otherTrack: "#779cf873",
    selection: "#ffcc6d",
    selectionEdge: "#ffdc9c",
    loop: "#60dfb2",
    playhead: "#ff818b",
  },
};

export function useCanvasColors() {
  const { resolvedTheme } = useTheme();
  return palettes[resolvedTheme];
}
