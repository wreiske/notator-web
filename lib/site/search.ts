/** Only public, editorial material goes into this index. No local song names or account data. */
export interface SearchItem {
  title: string;
  path: string;
  section: string;
  summary: string;
  terms: string;
  aliases?: string[];
}
export function normalize(query: string) {
  return query
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\bwhat[’']s\b/g, "what is")
    .replace(/\b(hr|u|k|sc|m)[ -](\d)/g, "$1$2")
    .replace(/\bsys[ -]ex\b/g, "sysex")
    .replace(/quantise/g, "quantize")
    .replace(
      /\b(song|file|track|guide|channel|instrument|part|pattern|device|module|note|revision|account|bank|port|key|sound|loop|score|demo|disk|drive|edit|effect|backup|keyboard|controller|link|patch|message|save|drum)s\b/g,
      "$1",
    )
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
const common = new Set([
  "a",
  "an",
  "and",
  "are",
  "at",
  "can",
  "do",
  "does",
  "for",
  "have",
  "how",
  "i",
  "in",
  "is",
  "it",
  "me",
  "my",
  "of",
  "on",
  "show",
  "the",
  "to",
  "what",
  "with",
  "your",
]);
function score(item: SearchItem, q: string, tokens: Set<string>) {
  const title = normalize(item.title);
  const teaser = normalize(item.summary + " " + item.section);
  const alternatives = (item.aliases ?? []).map(normalize);
  const words = normalize([item.terms, item.path, ...alternatives].join(" "));
  const phrase = Array.from(tokens).join(" ");
  const has = (text: string, word: string) => (" " + text + " ").includes(" " + word + " ");
  const strength = (text: string, token: string) => {
    if (has(text, token)) return 1;
    return token.length >= 2 && (" " + text).includes(" " + token) ? 0.55 : 0;
  };
  const definition = /^what (?:is|does) /.test(q);
  const lookup =
    item.section === "Glossary" && (title === phrase || normalize(item.terms) === phrase);
  const alternate = alternatives.some((a) => a === q || a === phrase || has(q, a));
  // A named action opens the walkthrough. A definition request puts the term first.
  let total =
    lookup && definition
      ? 160
      : alternate
        ? 100
        : title === q
          ? 70
          : has(title, q)
            ? 48
            : has(title, phrase)
              ? 40
              : has(teaser, phrase)
                ? 15
                : has(words, phrase)
                  ? 14
                  : 0;
  for (const token of tokens) {
    const best = Math.max(
      12 * strength(title, token),
      4 * strength(teaser, token),
      5 * strength(words, token),
    );
    if (!best) return 0;
    total += best;
  }
  // Keep the broad topics above individual comparisons for a general query.
  return item.section.startsWith("Compatibility ·") &&
    !/\b(test|check|compatibility|parity)\b/.test(q)
    ? total * 0.62
    : total;
}
export function search<T extends SearchItem>(items: T[], query: string) {
  const q = normalize(query)
    .replace(/^how does (.+) work$/, "what is $1")
    .replace(/^(define|meaning of) /, "what is ");
  if (!q) return items;
  const tokens = new Set(q.split(" ").filter((t) => !common.has(t)));
  if (!tokens.size) tokens.add(q);
  return items
    .map((item) => ({ item, rank: score(item, q, tokens) }))
    .filter((e) => e.rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .map((e) => e.item);
}
