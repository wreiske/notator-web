# Notator Online website

The public website is part of the same Next.js static export as the sequencer. The `app/(site)` route group provides its own header, footer, typography and document scrolling. Keep those styles under `.nt-site` or prefixed with `nt-`. The app keeps its own layout and uses a fixed viewport. Both use the same theme preference, session and sign-in form.

## Editing the site

| Change | Source |
| --- | --- |
| A guide or how-to | `lib/site/articles/`, registered in `lib/site/guides.ts` |
| Feature tour and examples | `lib/site/tour.ts` and `components/site/{Audition,TourDemos}.tsx` |
| Compatibility rows and evidence links | `lib/site/checklist.ts` |
| Online comparison, FAQ or glossary | `lib/site/{differences,faq,glossary}.ts` |
| Demo library | `lib/notator/demos.ts` and `lib/site/demos.ts` |
| Page descriptions and publication date | `lib/site/meta.ts` |
| Search, text references and public URL list | `lib/site/discovery.ts` and `lib/site/search.ts` |
| Crawl controls | `app/robots.ts`, route layouts, `public/_headers` and the API middleware |

Give each guide a stable slug, one topic, a clear action and three related guides. Section titles become fragment links. Text supports bold, inline code and links. The same material supplies the article, search result and plain-text guide. Add natural alternative phrases to `aliases` when the screen name is different from the musician’s words for a task. Check competing searches in both directions, such as importing and exporting MIDI.

Keep the publication date tied to the content, independent of the build clock. Compare the labels in each walkthrough with the current controls. Give each compatibility claim a link to a heading in the [report](parity.md) or its supporting notes. Distinguish emulator comparisons, software-only tests, partial support and unverified behavior. For example, matching the MIDI messages leaves the sound of the physical synth untested.

## Public and private material

The sitemap, search file and text references come from versioned editorial sources. They work without an account, database, remote API or private test corpus.

- [sitemap.xml](https://notator.online/sitemap.xml) lists canonical public URLs. Account, drive, shared and API URLs stay outside this list. The private layouts set `noindex`. Authentication and access checks still belong in the API.
- [site-search.json](https://notator.online/site-search.json) loads when the visitor opens site search. The query stays in the browser.
- [llms.txt](https://notator.online/llms.txt) links to the pages. [llms-full.txt](https://notator.online/llms-full.txt) includes the complete guide text, glossary, FAQs and compatibility evidence. Their response headers keep the duplicate text files out of ordinary search results.
- The community preview requests public listings and counts only when approaching that section. Keep account details, unpublished files, share tokens, local paths and private recordings out of all generated assets.
- `/player?open=1` opens the existing file picker. `/player?demo=…` accepts a bundled demo ID. A more specific song, file or share takes precedence over the picker.

## Artwork and audio

Give high priority to the homepage’s large illustration and the opening artwork on pages with a `PageIntro`. The latter uses a transparent inline image at widths up to 580 px, where the layout hides the picture. Keep that media query in sync with `sections.css`. Other illustrations load lazily at the size of their container.

Keep the 1440 px WebP master. The art script generates AVIF versions at 640, 768, 960, 1120 and 1440 px. WebP fallbacks are available at 640, 960 and 1440 px. For the smaller illustrations, `scripts/assets/objects.webp` holds six cells, each 512 pixels square. The script exports each at 240, 360 and 480 px in AVIF with a 480 px WebP fallback. Keep picture sizes and the rendered widths in sync when changing the layout.

The homepage illustration uses the [Atari 1040STF museum photos](https://vintagecomputermuseum.com/collection/atari-1040stf-second-example/) and the [1040ST owner's manual](https://manuals.plus/m/5a3cf0624c2c7797670c655a0f6d53399a78853f77580a4b71f451c155c8afa7) as hardware references. The drive faces right. The mouse cable passes under the keypad to port 0. The display combines the arrangement and score from the Notator 3.21 screenshots. When replacing the master, check the positions of the notes and stars in the dark theme’s `studio-accents` filter.

Commit the generated `lib/site/artwork.json` alongside the images. It includes content hashes on all AVIF URLs, the Atari WebP fallbacks and the homepage share card so a cached copy cannot mask an update. The export check verifies those hashes. The script also creates the icon and 1200 × 630 social cards with the fonts from the export. It renders the three score excerpts from `N_TUPLET.SON` using the app’s own score components.

The MP3s are checked-in excerpts of the public demo files. They use the scheduled MIDI performance and the built-in synth at 44.1 kHz in stereo. The three roughly 32-second previews start near 2.58 s (Alexa), 34.82 s (Saving02) and 2.06 s (SavingRC). The latter two use Auto Map. The preview waveform in `lib/site/peaks.json` uses 144 bins per recording.

The interactive mixer uses bars 6–9 of Alexa at 93 BPM. Channel 10 supplies drums, 2 bass, 3 guitar, and 1, 4 and 6 keys. Each stem has 455,226 decoded stereo frames at 44.1 kHz. Preserve their relative levels and common start position when replacing them. The component starts all four on one Web Audio clock. The tests check the visual note positions in `lib/site/mix.json` against the public MIDI sequence and the groove lesson against the Rust timing engine. No private recording is required to build or check the site.

## Verification

Run the following from the repository root with Node 22 and the project dependencies installed.

```sh
npm run build
npm run site:check
node --test tests/site*.test.cjs tests/player-components.test.cjs tests/synth.test.cjs tests/piano-roll.test.cjs
npm run lint
npm test
```

After changing titles, visual assets, demo notation or public paths, run `npm run site:art` **after an initial build** to use the exported fonts. Build again to copy the new images into `out` and repeat the checks. For a new top-level route, add an entry to `publicPages`, an entry to the cover list in `scripts/site-cards.cjs` and a link from an existing page. Guide and feature cards use the article data automatically.

The export check parses the actual HTML, structured data and sitemap without loading pages in a browser. It checks labels, canonical URLs, local resources, share cards, internal destinations, private exclusions and discovery files. The Linux desktop build runs these checks and the isolated site and player tests. The first-load gzip budgets for linked assets are 215 KiB of JavaScript on the homepage and community, 440 KiB in the player and 40 KiB of CSS on each. These estimates exclude subsequent requests such as instrument samples and tools opened on demand.

For a visual pass, try a small phone and a wide desktop in both themes. Follow a guide into the player, search by keyboard, change songs during a preview, solo the mixer, try a print preview, and verify navigation back to a bookmarked section. After deployment, check the clean URLs on Cloudflare Pages, including nested guide paths, a missing page, the text files and a byte-range request for preview audio. The [community deployment notes](community.md) cover changes to the service bindings and data model.

## Player and performance checks

1. Test the empty player and [Alexa’s Song](https://notator.online/player?demo=alexa) separately. Try 320 × 568, 390 × 844, 480 × 320, 844 × 390, 768 × 1024, 1024 × 600 and a wide desktop. Check both themes. Inspect the computed styles on Menu and Piano roll. They should use the 13 px and 12 px sans-serif styles on phones. Switch panels and rotate with a track selected. The filter, selection and playback position should survive.
2. Jump to bar two. Select Drums, open the piano roll, solo, play, stop and return. Pan, select a note, try the inspector, then cancel the draft. Open Events and Matrix, check the keyboard and return to Events. Try the score, Auto Map and the file picker. Check that the transport stays usable and that dialogs return focus on close.
3. For local interaction measurements start a fresh navigation to `/?vitals=1` or `/player?demo=alexa&vitals=1` in Chrome. Filter the console for `[Notator vitals]`. Interact, then switch to a different tab to flush the last values. The optional diagnostic in `instrumentation-client.ts` logs metric names, values and ratings locally. Compare INP processing with the duration of the longest event in that frame. When the browser reports a long animation frame, the log also breaks down script, layout, paint and remaining time. It sends no reports. A single visit does not establish the 75th percentile for real visitors.
4. Run Lighthouse on the public URLs without the diagnostic flag. Use the mobile default and repeat with `--preset=desktop`. Compare the median of at least three runs under the same conditions. Keep Total Blocking Time separate from Interaction to Next Paint. Check for real-user results in [PageSpeed Insights](https://pagespeed.web.dev/) when available.

```sh
npx --yes lighthouse@13.8.0 'https://notator.online/player?demo=alexa' \
  --chrome-flags="--headless=new" --only-categories=performance,accessibility,best-practices,seo \
  --output=json --output-path=/tmp/notator-mobile.json
```
