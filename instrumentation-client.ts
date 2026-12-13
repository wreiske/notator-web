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
      onINP(
        (metric) => {
          if (!metric.entries.length) return;
          const timing = metric.attribution;
          const phases = [timing.inputDelay, timing.processingDuration, timing.presentationDelay];
          // Keyboard activation can dispatch a nested click. Summing their
          // durations would count the same work twice.
          const longestEvent = timing.processedEventEntries.reduce(
            (longest, event) => Math.max(longest, event.processingEnd - event.processingStart),
            0,
          );
          // Processing can also include work *between* events. Report only
          // durations, never the underlying entries, scripts or DOM targets.
          const work = [
            timing.totalScriptDuration,
            timing.totalStyleAndLayoutDuration,
            timing.totalPaintDuration,
            timing.totalUnattributedDuration,
          ];
          report(
            metric,
            [
              ` · waiting / processing / presentation ${phases.map(Math.round).join(" / ")} ms`,
              ` · longest event ${Math.round(longestEvent)} ms`,
              timing.longAnimationFrameEntries.length
                ? ` · script / layout / paint / other ${work.map((n) => Math.round(n ?? 0)).join(" / ")} ms`
                : "",
            ].join(""),
          );
        },
        { ...options, durationThreshold: 16, includeProcessedEventEntries: true },
      );
    })
    .catch(() => console.warn("[Notator vitals] Unable to start diagnostics."));
}
