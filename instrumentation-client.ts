import type { Metric } from "web-vitals";

// Opt-in, local-only QA on the deployed build. Never report URLs, event
// targets, filenames or account data. Ordinary page loads skip this chunk.
if (new URLSearchParams(window.location.search).get("vitals") === "1") {
  void import("web-vitals")
    .then(({ onCLS, onINP, onLCP }) => {
      const report = ({ name, value, rating }: Metric) => {
        const formatted = name === "CLS" ? value.toFixed(4) : Math.round(value) + " ms";
        console.info(`[Notator vitals] ${name} ${formatted} (${rating})`);
      };
      onLCP(report, { reportAllChanges: true });
      onCLS(report, { reportAllChanges: true });
      onINP(report, { reportAllChanges: true, durationThreshold: 16 });
    })
    .catch(() => console.warn("[Notator vitals] Unable to start diagnostics."));
}
