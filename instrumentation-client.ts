import type { Metric } from "web-vitals";

// Opt-in, local-only QA on the deployed build. Never report URLs, event
// targets, filenames or account data. Ordinary page loads skip this chunk.
if (new URLSearchParams(window.location.search).get("vitals") === "1") {
  void import("web-vitals/attribution")
    .then(({ onCLS, onINP, onLCP }) => {
      const report = ({ name, value, rating }: Metric, detail = "") => {
        const formatted = name === "CLS" ? value.toFixed(4) : Math.round(value) + " ms";
        console.info(`[Notator vitals] ${name} ${formatted} (${rating})${detail}`);
      };
      const options = { reportAllChanges: true, generateTarget: () => "" };
      onLCP(report, options);
      onCLS(report, options);
      onINP((metric) => {
        const { inputDelay, processingDuration, presentationDelay } = metric.attribution;
        const phases = [inputDelay, processingDuration, presentationDelay].map(Math.round);
        report(metric, ` · waiting / processing / presentation ${phases.join(" / ")} ms`);
      }, { ...options, durationThreshold: 16 });
    })
    .catch(() => console.warn("[Notator vitals] Unable to start diagnostics."));
}
