// Offline verification of the static Next.js export. JSDOM parses HTML only.
// No scripts run and no site, account, external resource or API is accessed.
require("../tests/register.cjs");
const { readFileSync, existsSync } = require("node:fs");
const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const { gzipSync } = require("node:zlib");
const { JSDOM } = require("jsdom");
const sharp = require("sharp");
const { paths, searchIndex, guideDirectory, fullDocs } = require("../lib/site/discovery.ts");
const { absolute, origin, shareImage } = require("../lib/site/meta.ts");
const { checkCount } = require("../lib/site/checklist.ts");
const { definitions } = require("../lib/site/glossary.ts");
const { questions } = require("../lib/site/faq.ts");
const { DEMO_FILES } = require("../lib/notator/demos.ts");

function read(path) {
  return readFileSync("out/" + path, "utf8");
}
function imageVersion(file) {
  return createHash("sha256").update(readFileSync("out" + file)).digest("hex").slice(0, 10);
}
const privatePaths = ["/files", "/shared", "/profile"];
const anchors = new Map();
const links = [];
const titles = new Set(),
  descriptions = new Set();
const graph = new Map();
const issues = [];
const only = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());
function expect(value, message) {
  if (!value) issues.push(message);
}
// Count each referenced script once, including module preloads. Dynamic
// editor chunks should never be in the initial player or community payload.
const compressed = new Map();
function sizeKiB(files) {
  let bytes = 0;
  for (const path of new Set(files)) {
    if (!compressed.has(path)) compressed.set(path, gzipSync(readFileSync("out" + path)).length);
    bytes += compressed.get(path);
  }
  return Math.ceil(bytes / 1024);
}

async function page(route) {
  const publicPage = paths.includes(route);
  const marketing = publicPage && route !== "/player" && route !== "/community";
  const filename = route === "/" ? "index.html" : route.slice(1) + ".html";
  const dom = new JSDOM(read(filename), { url: absolute(route) });
  const d = dom.window.document;
  const all = (s) => [...d.querySelectorAll(s)];
  const check = (success, message) => expect(success, route + " · " + message);
  const one = (selector) => {
    const nodes = all(selector);
    check(nodes.length === 1, selector + " × " + nodes.length);
    return nodes[0];
  };
  try {
    const robots = one('meta[name="robots"]')?.content;
    if (!publicPage) {
      check(robots?.includes("noindex"), "private and error pages must not be indexed");
      return;
    }
    check(robots?.startsWith("index"), "public page blocked");
    check(one("html")?.lang === "en", "missing language");
    check(one('link[rel="canonical"]')?.href === absolute(route), "wrong canonical");
    one("h1");
    one("main");
    const description = one('meta[name="description"]')?.content;
    check(description && !descriptions.has(description), "missing or duplicated description");
    descriptions.add(description);
    check(d.title && !titles.has(d.title), "missing or duplicated title");
    titles.add(d.title);
    const card = shareImage(route);
    const cardUrl = absolute(route === "/" ? card + "?v=" + imageVersion(card) : card);
    for (const [key, expected] of [
      ["og:title", d.title],
      ["og:description", description],
      ["og:url", absolute(route)],
      ["og:image", cardUrl],
      ["og:image:width", "1200"],
      ["og:image:height", "630"],
    ]) {
      const value = one('meta[property="' + key + '"]')?.content;
      // Next serializes the origin without a slash in the root Open Graph tag.
      check(key === "og:url" ? value && new URL(value).href === expected : value === expected, key);
    }
    const { width, height } = await sharp("out" + card).metadata();
    check(width === 1200 && height === 630, "incorrect share art dimensions");
    check(
      one('meta[name="twitter:image"]')?.content === cardUrl,
      "twitter:image",
    );
    const ids = all("[id]").map((a) => a.id);
    check(ids.length === new Set(ids).size, "duplicate id");
    anchors.set(route, new Set(ids));
    graph.set(route, new Set());
    for (const a of all("a[href]")) {
      if (!a.textContent.trim() && !a.getAttribute("aria-label"))
        check(false, "unnamed link " + a.href);
      if (a.origin === origin) links.push([route, a.href]);
      else check(a.protocol === "https:", "non-HTTPS link");
    }
    const data = all('script[type="application/ld+json"]').map((s) => JSON.parse(s.textContent));
    const js = all('script[src],link[rel="preload"][as="script"],link[rel="modulepreload"]')
      .map((node) => new URL(node.src || node.href).pathname);
    if (["/", "/player", "/community"].includes(route)) {
      const css = all('link[rel="stylesheet"]').map((s) => new URL(s.href).pathname);
      const scripts = sizeKiB(js);
      const styles = sizeKiB(css);
      const budget = route === "/player" ? 440 : 215;
      console.log(route, "initial gzip estimate (KiB)", {
        html: sizeKiB(["/" + filename]), scripts, styles,
      });
      check(scripts > 0 && scripts <= budget, `initial JS ${scripts} KiB exceeds ${budget} KiB or is missing`);
      check(styles > 0 && styles <= 40, `initial CSS ${styles} KiB exceeds 40 KiB or is missing`);
    }
    if (marketing) {
      one(".notator-frame>.nt-site");
      check(
        data.some((d) => d["@type"] !== "BreadcrumbList"),
        "page structured data missing",
      );
      // Structured URLs must describe resources a reader can reach. @id values
      // identify entities in the graph and are not navigation targets.
      JSON.stringify(data, (key, value) => {
        if (key !== "@id" && typeof value === "string" && value.startsWith(origin)) {
          links.push(["structured data for " + route, value]);
        }
        return value;
      });
      for (const f of all("button,input,select"))
        check(
          f.textContent.trim() || f.getAttribute("aria-label") || f.labels?.length,
          "unnamed control " + f.outerHTML.slice(0, 90),
        );
      for (const script of js)
        check(
          !/son_parser_bg[^"']*[.]wasm/.test(read(script)),
          "workstation loaded on a marketing page",
        );
      for (const a of all("audio")) check(a.preload === "none" && !a.autoplay, "audio preloaded");
      for (const img of all("img"))
        check(
          img.hasAttribute("alt") && img.hasAttribute("width") && img.hasAttribute("height"),
          "unsized or unlabeled image",
        );
      if (route === "/") {
        check(
          one(".nt-machine img")?.getAttribute("fetchpriority") === "high",
          "hero loading priority",
        );
        check(
          data.some((row) => row["@graph"]?.some(
            (g) => g["@type"] === "WebApplication" && g.image === cardUrl,
          )),
          "application metadata",
        );
      }
      if (route.startsWith("/guides/")) {
        const article = data.find((row) => row["@type"] === "Article");
        check(article?.headline === one("h1")?.textContent, "article headline");
        check(article?.mainEntityOfPage === absolute(route), "article canonical");
        check(all(".nt-prose section").length >= 3, "missing article sections");
        check(
          !/\*\*|\]\(\/|\x60/.test(one(".nt-prose")?.textContent || ""),
          "unprocessed article markup",
        );
      }
      if (route === "/compatibility") {
        const checks = data.find((d) => d["@type"] === "CollectionPage")?.mainEntity;
        check(checks?.itemListElement.length === checkCount, "checklist structured data");
        check(all(".nt-register li").length === checkCount, "incomplete checklist");
      }
      if (route === "/glossary") {
        const glossary = data.find((entry) => entry["@type"] === "DefinedTermSet");
        check(glossary?.hasDefinedTerm.length === definitions.length, "glossary structured data");
        for (const def of definitions)
          check(
            d.getElementById(def.id)?.textContent.includes(def.description),
            "definition missing",
          );
      }
      if (route === "/faq") {
        const faq = data.find((entry) => entry["@type"] === "FAQPage");
        check(faq?.mainEntity?.length === questions.length, "FAQ structured data");
        for (const q of questions)
          check(d.getElementById(q.id)?.textContent.includes(q.answer), "FAQ answer missing");
      }
    }
    for (const picture of all("picture.nt-machine, picture.nt-spot")) {
      const img = picture.querySelector("img");
      const avif = picture.querySelector('source[type="image/avif"]');
      check(img?.sizes && img.sizes === avif?.sizes, "artwork sizes disagree");
      if (picture.matches(".nt-machine")) {
        check(
          img?.srcset.split(",").some((v) => v.trim().split(/\s+/)[0] === img.getAttribute("src")),
          "hero fallback URL should be one of the WebP variants",
        );
      }
      if (!picture.matches(".nt-intro-main picture.nt-spot")) continue;
      const mobile = picture.firstElementChild;
      check(
        mobile?.matches('source[media="(max-width: 580px)"]') &&
          /^data:image\/gif;base64,[a-z0-9+/=]+$/i.test(mobile.srcset),
        "hidden intro should make no image request",
      );
      check(
        picture.querySelector('img[loading="eager"][fetchpriority="high"]'),
        "visible intro loading priority",
      );
    }
    for (const source of all("source[srcset],img[srcset]")) {
      if (source.matches(".nt-intro-main picture.nt-spot > source:first-child")) continue;
      const alternatives = source.getAttribute("srcset").split(",");
      const image = source.matches("img") ? source : source.closest("picture")?.querySelector("img");
      for (const variant of alternatives) {
        const [url, descriptor] = variant.trim().split(/\s+/);
        const { pathname: file, searchParams } = new URL(url, origin);
        check(
          url.startsWith("/studio/") && file.startsWith("/studio/") && existsSync("out" + file),
          "missing image variant " + url,
        );
        if (file.endsWith(".avif") || source.closest(".nt-machine")) {
          check(searchParams.get("v") === imageVersion(file), "stale image URL, rerun site:art for " + file);
        }
        if (descriptor?.endsWith("w")) {
          const { width, height } = await sharp("out" + file).metadata();
          check(
            width + "w" === descriptor &&
              image?.width > 0 && image.height > 0 &&
              width * image.height === height * image.width,
            "wrong artwork descriptor " + variant,
          );
        }
      }
    }
    for (const e of all(
      'img[src],script[src],audio[src],link[rel="stylesheet"],link[rel="icon"],link[rel="apple-touch-icon"],link[rel="preload"][href]',
    )) {
      const url = new URL(e.src ?? e.href);
      check(
        url.origin === origin && existsSync("out" + decodeURIComponent(url.pathname)),
        "missing local asset " + url.pathname,
      );
    }
  } finally {
    dom.window.close();
  }
}

async function checkExport() {
  const map = new JSDOM(read("sitemap.xml"), { contentType: "application/xml" });
  only(
    Array.from(map.window.document.querySelectorAll("loc"), (n) => n.textContent),
    paths.map(absolute),
  );
  map.window.close();
  assert(read("robots.txt").includes(absolute("/sitemap.xml")));
  assert(read("robots.txt").includes("Disallow: /api/"));
  assert(!read("robots.txt").includes("Disallow: /guides"));
  assert.equal(read("llms.txt"), guideDirectory(), "stale directory");
  assert.equal(read("llms-full.txt"), fullDocs(), "stale reference");
  assert.deepEqual(JSON.parse(read("site-search.json")), searchIndex(), "stale search data");
  for (const route of [...paths, ...privatePaths, "/404"]) await page(route);
  for (const item of searchIndex()) links.push(["search", absolute(item.path)]);
  for (const [from, url] of links) {
    const { pathname, hash, searchParams } = new URL(url);
    if (!anchors.has(pathname)) {
      expect(
        privatePaths.includes(pathname) || existsSync("out" + decodeURIComponent(pathname)),
        from + " · broken internal link " + url,
      );
      continue;
    }
    graph.get(from)?.add(pathname);
    if (hash)
      expect(
        anchors.get(pathname).has(decodeURIComponent(hash.slice(1))),
        from + " · missing anchor " + url,
      );
    if (searchParams.has("demo"))
      expect(
        DEMO_FILES.some((d) => d.id === searchParams.get("demo")),
        from + " · unrecognized demo",
      );
  }
  const reachable = new Set(["/"]);
  for (const path of reachable) for (const next of graph.get(path) ?? []) reachable.add(next);
  for (const path of paths) expect(reachable.has(path), "unreachable page " + path);
  if (issues.length)
    throw Error(issues.length + " export issues\n" + issues.slice(0, 18).join("\n"));
  console.log(
    "Verified",
    paths.length,
    "public pages,",
    links.length,
    "internal links, metadata URLs and search destinations,",
    checkCount,
    "checks and private-page exclusions.",
  );
}
checkExport().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
