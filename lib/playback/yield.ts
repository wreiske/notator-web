// Allow the browser to process input, transport callbacks and paint between
// expensive phases of song and sample loading. Keep the continuation's
// priority where supported, otherwise resume in the next timer task.
export function yieldToBrowser(): Promise<void> {
  const scheduler = (window as Window & { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0));
}
