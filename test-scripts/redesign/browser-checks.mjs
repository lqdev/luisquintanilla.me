#!/usr/bin/env node

import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";
import { summarizeBrowserResults } from "./browser-report.mjs";
import { runPostActionChecks } from "./post-actions-checks.mjs";

const engines = { chromium, firefox, webkit };
const requestedEngines = process.env.BROWSER_ENGINES
  ?.split(",")
  .map((name) => name.trim())
  .filter(Boolean);
const selectedEngines = Object.entries(engines).filter(
  ([name]) => !requestedEngines || requestedEngines.includes(name),
);
const viewports = [
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [320, 800],
];
const profileViewports = [
  { label: "desktop", width: 1440, height: 900, avatarSize: 96 },
  { label: "mobile", width: 390, height: 844, avatarSize: 80 },
];

const contactDestinations = [
  "/gravatar",
  "/linkedin",
  "/assets/images/contact/qr-linkedin.png",
  "/mastodon",
  "/assets/images/contact/qr-mastodon.png",
  "/github",
  "/assets/images/contact/qr-github.png",
  "/twitter",
  "/assets/images/contact/qr-twitter.png",
  "/bluesky",
  "/assets/images/contact/qr-bluesky.png",
  "/vcard.vcf",
  "/assets/images/contact/qr-vcard.png",
  "/mecard.txt",
  "/assets/images/contact/qr-mecard.png",
];

const mimeTypes = {
  ".css": "text/css",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".json": "application/json",
  ".jsonld": "application/ld+json",
  ".md": "text/markdown",
  ".mjs": "text/javascript",
  ".m3u": "audio/x-mpegurl",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".opml": "text/x-opml",
  ".png": "image/png",
  ".rss": "application/rss+xml",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".vcf": "text/vcard",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".gpx": "application/gpx+xml",
  ".xml": "application/xml",
};

const leafletDouble = `
globalThis.__leafletMarkerCount = 0;
globalThis.L = {
  map() {
    return {
      setView() { return this; },
      fitBounds() { return this; }
    };
  },
  tileLayer() {
    return { addTo() { return this; } };
  },
  marker() {
    globalThis.__leafletMarkerCount += 1;
    return {
      addTo() { return this; },
      bindPopup() { return this; }
    };
  }
};`;

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    if (!key?.startsWith("--") || argv[index + 1] === undefined) {
      throw new Error(`Invalid argument near ${key ?? "end"}`);
    }
    args[key.slice(2)] = argv[index + 1];
  }
  for (const required of ["baseline", "candidate", "fixtures", "out"]) {
    if (!args[required]) throw new Error(`Missing --${required}`);
  }
  return args;
}

async function resolveFile(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(new URL(urlPath, "http://local").pathname);
  } catch {
    return null;
  }
  const relative = decoded.replace(/^\/+/, "");
  const direct = path.resolve(root, relative);
  if (!direct.startsWith(path.resolve(root) + path.sep) && direct !== path.resolve(root)) {
    return null;
  }
  for (const candidate of [direct, path.join(direct, "index.html")]) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        if ((await fs.stat(candidate)).isFile()) return candidate;
        break;
      } catch (error) {
        if (["ENOENT", "ENOTDIR", "EISDIR"].includes(error.code)) break;
        if (attempt === 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  }
  return null;
}

async function readFileWithRetry(file) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await fs.readFile(file);
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
}

async function serve(root) {
  const server = http.createServer(async (request, response) => {
    try {
      if (!["GET", "HEAD"].includes(request.method ?? "")) {
        response.writeHead(405).end();
        return;
      }
      const file = await resolveFile(root, request.url ?? "/");
      if (!file) {
        response.writeHead(404).end();
        return;
      }
      const content = await readFileWithRetry(file);
      response.writeHead(200, {
        "content-type": mimeTypes[path.extname(file).toLowerCase()] ?? "application/octet-stream",
        "content-length": content.length,
      });
      response.end(request.method === "HEAD" ? undefined : content);
    } catch (error) {
      console.error(`Static server request failed for ${request.url}:`, error);
      if (!response.headersSent) {
        response.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
      }
      response.end("Temporary local validation I/O failure");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function routeBlocker(origin) {
  return async (route) => {
    const request = route.request();
    const url = request.url();
    const sameOrigin = url.startsWith(`${origin}/`) || url === origin;
    const localData = url.startsWith("data:") || url.startsWith("blob:");
    if (url.startsWith("https://cdn.jsdelivr.net/npm/mermaid/")) {
      await route.fulfill({
        contentType: "text/javascript",
        body: "globalThis.mermaid={initialize(){},init(){},run(){return Promise.resolve();}};",
      });
      return;
    }
    if (url === "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js") {
      await route.fulfill({ contentType: "text/javascript", body: leafletDouble });
      return;
    }
    if (url === "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css") {
      await route.fulfill({ contentType: "text/css", body: ".leaflet-container{position:relative;}" });
      return;
    }
    if (!sameOrigin && !localData) {
      await route.abort("blockedbyclient");
      return;
    }
    if (!["GET", "HEAD"].includes(request.method())) {
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  };
}

async function assertBrowseCardContract(page) {
  const cards = page.locator(".content-card.browse-card");
  const cardCount = await cards.count();
  if (cardCount < 1) throw new Error("Missing initial browse cards");
  if (await cards.locator(".e-content").count()) {
    throw new Error("Browse cards expose truncated e-content instead of p-summary");
  }
  if ((await cards.locator(".browse-excerpt").count()) < 1) {
    throw new Error("Initial browse cards contain no authored excerpts");
  }

  const defects = await cards.evaluateAll((items) =>
    items
      .map((card) => {
        const problems = [];
        if (!card.querySelector(".browse-type-icon")) problems.push("type icon");
        if (!card.querySelector(".browse-type-label")) problems.push("type label");
        if (card.querySelectorAll(".copy-permalink-btn").length !== 1) problems.push("copy");
        if (card.querySelectorAll(".web-share-btn").length !== 1) problems.push("share");
        if (card.querySelectorAll(".qr-code-disclosure").length !== 1) problems.push("qr");
        return problems.length ? { type: card.dataset.type, problems } : null;
      })
      .filter(Boolean),
  );
  if (defects.length) throw new Error(`Initial browse contract failures: ${JSON.stringify(defects)}`);
}

async function assertLazyBrowseType(page, filterType, metadataSelector) {
  const filter = page.locator(`.filter-btn[data-filter="${filterType}"]`);
  if ((await filter.count()) !== 1) throw new Error(`Missing ${filterType} browse filter`);
  await filter.click();
  await page.waitForTimeout(500);

  const lazyCards = page.locator("#timelineItems .browse-card");
  if (!(await lazyCards.count())) {
    throw new Error(`No ${filterType} browse cards were rendered`);
  }
  const typedCard = lazyCards.filter({
    has: page.locator(`.browse-type-marker[data-type="${filterType}"]`),
  }).first();
  if (!(await typedCard.count())) {
    throw new Error(`${filterType} card used a different type projection`);
  }
  if (!(await typedCard.locator(".browse-type-icon").count())) {
    throw new Error(`${filterType} card has no type icon`);
  }
  if (!(await typedCard.locator(".copy-permalink-btn").count())
      || !(await typedCard.locator(".web-share-btn").count())
      || !(await typedCard.locator(".qr-code-disclosure").count())) {
    throw new Error(`${filterType} card is missing shared actions`);
  }
  if (metadataSelector && !(await typedCard.locator(metadataSelector).count())) {
    throw new Error(`${filterType} card is missing authored metadata`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function timelineInteractionChecks(browser, server, candidateRoot, out, engineName) {
  for (const viewport of [[1440, 900], [390, 844]]) {
    const label = `${viewport[0]}x${viewport[1]}`;
    const context = await browser.newContext({
      viewport: { width: viewport[0], height: viewport[1] },
      serviceWorkers: "block",
      colorScheme: "dark",
    });
    await context.route("**/*", routeBlocker(server.origin));
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);

    await page.goto(`${server.origin}/?campaign=keep#timeline`, { waitUntil: "load" });
    const initialCardCount = await page.locator(".content-card").count();
    assert(initialCardCount === 20, "Expected 20 initial items");
    const firstOlderPage = await page.evaluate(async () => {
      const path = document.querySelector("#loadMoreBtn")?.href;
      if (!path) throw new Error("Missing static pagination link");
      const response = await fetch(path, { headers: { Accept: "text/html" } });
      if (!response.ok) throw new Error(`Static page request failed: ${response.status}`);
      const pageDocument = new DOMParser().parseFromString(
        await response.text(),
        "text/html",
      );
      const root = pageDocument.querySelector('[data-timeline-mode="paged"]');
      return {
        page: Number.parseInt(root?.dataset.page || "", 10),
        pageSize: Number.parseInt(root?.dataset.pageSize || "", 10),
        cardCount: pageDocument.querySelectorAll("#timelineItems .content-card").length,
      };
    });
    assert(
      firstOlderPage.page === 2
        && firstOlderPage.pageSize === 100
        && firstOlderPage.cardCount === firstOlderPage.pageSize,
      "Static timeline page 2 must contain one 100-card older batch",
    );
    const expectedOneBatchCount = initialCardCount + firstOlderPage.cardCount;
    assert(
      expectedOneBatchCount === 120,
      "One automatic batch should leave 120 cards (20 initial plus one 100-card page)",
    );
    assert(
      (await page.locator('script[type="application/json"]').count()) === 0,
      "Homepage embedded an all-content payload",
    );
    await page.screenshot({
      path: path.join(out, `candidate-${engineName}-${label}-timeline-20.png`),
      fullPage: false,
    });

    const postsFilter = page.locator('.filter-btn[data-filter="posts"]');
    await postsFilter.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".content-card").length === 20 &&
        [...document.querySelectorAll(".content-card")].every(
          (card) => card.dataset.filterKey === "posts",
        ),
    );
    const filteredUrl = new URL(page.url());
    assert(filteredUrl.pathname === "/", "Enhanced filter did not return to the home route");
    assert(
      filteredUrl.searchParams.get("campaign") === "keep"
        && filteredUrl.searchParams.get("filter") === "posts"
        && filteredUrl.hash === "#timeline",
      "Enhanced filter did not preserve query and fragment state",
    );
    assert(
      await page.evaluate(() => {
        const cards = [...document.querySelectorAll(".content-card")];
        return new Set(cards.map((card) => card.id)).size === cards.length &&
          cards.every((card) =>
            card.querySelector(".title-link")?.getAttribute("href") === card.dataset.url,
          );
      }),
      "Enhanced entries did not preserve stable IDs and canonical actions",
    );

    await page.goBack();
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".content-card").length === 20 &&
        document.querySelector('.filter-btn[data-filter="all"]')
          ?.getAttribute("aria-current") === "page",
    );
    await page.goForward();
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".content-card").length === 20 &&
        [...document.querySelectorAll(".content-card")].every(
          (card) => card.dataset.filterKey === "posts",
        ),
    );

    await page.locator('.filter-btn[data-filter="all"]').click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-timeline-mode="paged"]')?.dataset.filter === "all" &&
        document.querySelectorAll("#initialContent .content-card").length === 20,
    );
    await page.locator("#loadMoreSection").scrollIntoViewIfNeeded();
    await page.waitForFunction(
      (count) => document.querySelectorAll(".content-card").length === count,
      expectedOneBatchCount,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(500);
    await page.locator("#loadMoreSection").scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    assert(
      (await page.locator(".content-card").count()) === expectedOneBatchCount,
      "Intersection loading appended more than one automatic batch",
    );

    const progressiveBefore = await page
      .locator("#progressiveContent .content-card")
      .evaluateAll((cards) => cards.map((card) => card.id));
    const expectedPageIds = await page.evaluate(async () => {
      const path = document.querySelector("#loadMoreBtn")?.href;
      if (!path) throw new Error("Missing static pagination link");
      const response = await fetch(path, { headers: { Accept: "text/html" } });
      if (!response.ok) throw new Error(`Static page request failed: ${response.status}`);
      const documentPage = new DOMParser().parseFromString(await response.text(), "text/html");
      return [...documentPage.querySelectorAll("#timelineItems .content-card")]
        .map((card) => card.id);
    });
    assert(expectedPageIds.length > 0, "Static timeline page has no item IDs");
    await page.locator("#loadMoreBtn").click();
    await page.waitForFunction(
      (count) => document.querySelectorAll(".content-card").length === count,
      expectedOneBatchCount + expectedPageIds.length,
    );
    const progressiveAfter = await page
      .locator("#progressiveContent .content-card")
      .evaluateAll((cards) => cards.map((card) => card.id));
    assert(
      JSON.stringify(progressiveAfter.slice(progressiveBefore.length)) === JSON.stringify(expectedPageIds),
      "Loaded older-page item IDs did not match its static HTML page",
    );
    await page.screenshot({
      path: path.join(out, `candidate-${engineName}-${label}-timeline-paged.png`),
      fullPage: false,
    });

    await page.evaluate(() => window.scrollTo({ top: 1200, behavior: "instant" }));
    await page.waitForTimeout(300);
    const savedPosition = await page.evaluate(() => {
      const anchor = [...document.querySelectorAll(".content-card")].find(
        (card) => card.getBoundingClientRect().bottom > 0,
      );
      return {
        scrollY: window.scrollY,
        anchorId: anchor?.id || "",
        anchorTop: anchor?.getBoundingClientRect().top ?? 0,
      };
    });
    await page.evaluate(() =>
      document.querySelector('.filter-btn[data-filter="notes"]').click(),
    );
    await page.waitForFunction(() =>
      document.querySelector(".content-card")?.dataset.filterKey === "notes",
    );
    await page.goBack();
    await page.waitForFunction(() => document.querySelectorAll(".content-card").length === 220);
    let restoredScroll = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await page.waitForTimeout(300);
      restoredScroll = await page.evaluate((saved) => {
        const anchor = saved.anchorId ? document.getElementById(saved.anchorId) : null;
        return (
          Math.abs(window.scrollY - saved.scrollY) < 250 ||
          (anchor && Math.abs(anchor.getBoundingClientRect().top - saved.anchorTop) < 50)
        );
      }, savedPosition);
      if (restoredScroll) break;
    }
    assert(
      restoredScroll,
      "Back did not restore the prior timeline scroll position",
    );
    await page.goForward();
    await page.waitForFunction(() =>
      document.querySelector(".content-card")?.dataset.filterKey === "notes",
    );
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const previousCount = await page.locator(".content-card").count();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      try {
        await page.waitForFunction(
          (count) => document.querySelectorAll(".content-card").length > count,
          previousCount,
          { timeout: 2000 },
        );
      } catch (error) {
        if (error.name !== "TimeoutError") throw error;
        const loadError = await page.locator("#timelineLoadStatus").textContent();
        assert(!loadError.trim(), `Automatic timeline loading failed: ${loadError}`);
        break;
      }
    }
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    assert(
      await page.evaluate(
        () =>
          Math.abs(
            document.documentElement.scrollHeight - innerHeight - window.scrollY,
          ) < 50,
      ),
      "Footer is unreachable",
    );

    await page.locator('.filter-btn[data-filter="all"]').click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-timeline-mode="paged"]')?.dataset.filter === "all" &&
        document.querySelectorAll("#initialContent .content-card").length === 20,
    );

    await page.goto(`${server.origin}/?filter=not-a-real-filter&campaign=keep#deep`);
    await page.waitForFunction(
      () => document.querySelector("#timelineEmpty")?.textContent.trim() === "No entries found.",
    );
    assert(await page.locator("#timelineEmpty").isVisible(), "Missing exact empty state");

    const boundaryDate = await page.evaluate(async () => {
      const loadPage = async (path) => {
        const response = await fetch(path, { headers: { Accept: "text/html" } });
        if (!response.ok) throw new Error(`Static timeline page request failed: ${path}`);
        return new DOMParser().parseFromString(await response.text(), "text/html");
      };
      const [pageThree, pageFour] = await Promise.all([
        loadPage("/timeline/all/page/3/"),
        loadPage("/timeline/all/page/4/"),
      ]);
      const pageThreeItems = pageThree.querySelectorAll("#timelineItems .content-card");
      const pageFourItems = pageFour.querySelectorAll("#timelineItems .content-card");
      const lastDate = pageThreeItems.item(pageThreeItems.length - 1)?.dataset.dateKey;
      const firstDate = pageFourItems.item(0)?.dataset.dateKey;
      return lastDate && lastDate === firstDate ? lastDate : null;
    });
    assert(boundaryDate, "Fixture is missing its duplicate-day page boundary");
    await page.goto(`${server.origin}/timeline/all/page/3/`, { waitUntil: "load" });
    const staticPageFirstId = await page.locator(".content-card").first().getAttribute("id");
    await page.evaluate(() =>
      document.querySelector('.filter-btn[data-filter="notes"]').click(),
    );
    await page.waitForFunction(
      () => document.querySelector(".content-card")?.dataset.filterKey === "notes",
    );
    await page.goBack();
    await page.waitForFunction((id) =>
      document.querySelector(".content-card")?.id === id &&
      window.location.pathname === "/timeline/all/page/3/",
    staticPageFirstId);
    await page.locator("#loadMoreSection").scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelectorAll(".content-card").length === 200);
    assert(
      (await page.locator(
        `.timeline-date-group[data-date-key="${boundaryDate}"]`,
      ).count()) === 1,
      "Same-day groups duplicated across an appended page boundary",
    );

    await page.goto(`${server.origin}/`, { waitUntil: "load" });
    await page.locator('.filter-btn[data-filter="featured"]').click();
    await page.waitForURL(`${server.origin}/featured/`);
    assert((await page.locator(".content-card").count()) === 5, "Expected five Featured items");
    assert(
      (await page.locator(".timeline-date-group").count()) === 0,
      "Featured was rendered as chronological date groups",
    );
    assert(
      (await page.locator(".publication-date:visible").count()) === 5,
      "Featured did not show a date on every item",
    );
    await page.screenshot({
      path: path.join(out, `candidate-${engineName}-${label}-featured.png`),
      fullPage: false,
    });
    await context.close();
  }
}

async function checkMemexInteractions(browser, engineName, server, graph, out, addResult) {
  const typeCounts = Object.groupBy(graph.nodes, (node) => node.entryType);
  const firstNode = graph.nodes[0];
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: "block",
    colorScheme: "dark",
  });
  await context.route("**/*", routeBlocker(server.origin));
  const page = await context.newPage();
  const pageErrors = [];
  const failedRequests = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("response", (response) => {
    if (
      response.url().startsWith(`${server.origin}/`) &&
      response.status() >= 400
    ) {
      failedRequests.push([response.status(), response.url()]);
    }
  });

  async function check(name, run) {
    try {
      await run();
      if (pageErrors.length) throw new Error(`Page errors: ${pageErrors}`);
      if (failedRequests.length) {
        throw new Error(`Failed local requests: ${JSON.stringify(failedRequests)}`);
      }
      addResult({
        site: "candidate",
        engine: engineName,
        viewport: "1280x900",
        route: "/resources/ai-memex/",
        check: `memex-${name}`,
        status: "PASS",
      });
    } catch (error) {
      console.error(`${engineName} ${name}: ${String(error)}`);
      await page.screenshot({
        path: path.join(out, `FAIL-candidate-${engineName}-memex-${name}.png`),
        fullPage: false,
      }).catch(() => {});
      addResult({
        site: "candidate",
        engine: engineName,
        viewport: "1280x900",
        route: "/resources/ai-memex/",
        check: `memex-${name}`,
        status: "FAIL",
        error: String(error),
      });
    } finally {
      pageErrors.length = 0;
      failedRequests.length = 0;
    }
  }

  await page.goto(`${server.origin}/resources/ai-memex/`, { waitUntil: "load" });
  await check("four-themes", async () => {
    const results = await page.evaluate(() => {
      const combinations = [
        ["night", ""],
        ["day", ""],
        ["night", "field"],
        ["day", "field"],
      ];
      return combinations.map(([theme, mode]) => {
        document.documentElement.dataset.theme = theme;
        if (mode) document.documentElement.dataset.mode = mode;
        else delete document.documentElement.dataset.mode;
        void document.body.offsetWidth;
        const pageSurface = getComputedStyle(
          document.querySelector(".ai-memex-page"),
        );
        const cardSurface = getComputedStyle(
          document.querySelector(".ai-memex-card"),
        );
        const typeColors = [...document.querySelectorAll(".ai-memex-filter .ai-memex-type-mark")]
          .map((mark) => getComputedStyle(mark).color);
        const shapes = [...document.querySelectorAll(".ai-memex-filter .ai-memex-type-mark")]
          .map((mark) => [...mark.classList].find((name) => name.startsWith("ai-memex-shape-")));
        return {
          theme,
          mode,
          surface: cardSurface.backgroundColor,
          text: pageSurface.color,
          typeColors: [...new Set(typeColors)],
          shapes: [...new Set(shapes)],
        };
      });
    });
    if (new Set(results.map((item) => `${item.surface}|${item.text}`)).size !== 4) {
      throw new Error("The four theme combinations did not produce independent surfaces");
    }
    const standard = results.filter((item) => !item.mode);
    if (standard.some((item) => item.typeColors.length !== 5)) {
      throw new Error("Standard themes did not preserve five distinct entry type colors");
    }
    const field = results.filter((item) => item.mode === "field");
    if (field.some((item) => item.typeColors.length !== 1 || item.shapes.length !== 5)) {
      throw new Error("Field themes did not remain distinguishable by all five shapes");
    }
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "night";
      delete document.documentElement.dataset.mode;
    });
    await page.screenshot({
      path: path.join(out, `candidate-${engineName}-memex-night-theme.png`),
      fullPage: false,
    });
  });
  await check("search-and-filters", async () => {
    const items = page.locator("#memex-entry-list > li");
    if ((await items.count()) !== graph.nodes.length) {
      throw new Error("Index did not render every graph node");
    }
    const entryType = Object.keys(typeCounts).sort()[0];
    await page.locator(`[data-filter="${entryType}"]`).click();
    const visible = await items.evaluateAll((nodes) =>
      nodes.filter((node) => !node.hidden).length,
    );
    if (visible !== typeCounts[entryType].length) {
      throw new Error(`Expected ${typeCounts[entryType].length} ${entryType} entries, got ${visible}`);
    }
    await page.locator('[data-filter="all"]').click();
    await page.locator("#memex-search").fill(firstNode.title);
    const matches = await items.evaluateAll((nodes) =>
      nodes
        .filter((node) => !node.hidden)
        .map((node) => node.textContent.toLocaleLowerCase()),
    );
    if (!matches.length || matches.some((text) => !text.includes(firstNode.title.toLocaleLowerCase()))) {
      throw new Error("Search returned entries unrelated to the title query");
    }
    await page.locator("#memex-search").fill("");
  });

  await check("graph-load", async () => {
    await page.goto(`${server.origin}/resources/ai-memex/graph/`, { waitUntil: "load" });
    await page.locator('#memex-graph[data-loaded="true"]').waitFor({ timeout: 30_000 });
    const graphRegion = page.locator("#memex-graph");
    if (await graphRegion.getAttribute("role") !== "group") {
      throw new Error("Interactive graph container is not exposed as a group");
    }
    if (!(await graphRegion.getAttribute("aria-label"))?.includes(`${graph.nodes.length} entries`)) {
      throw new Error("Interactive graph container is missing its entry count label");
    }
    const svg = page.locator("#memex-graph svg");
    if (await svg.getAttribute("aria-hidden") !== "true") {
      throw new Error("The SVG should defer to the keyboard-accessible graph list");
    }
  });
  await check("graph-dataset", async () => {
    const renderedNodes = await page.locator(".memex-graph-node").count();
    const renderedEdges = await page.locator(".memex-graph-edge").count();
    if (renderedNodes !== graph.nodes.length) {
      throw new Error(`Expected ${graph.nodes.length} graph nodes, got ${renderedNodes}`);
    }
    const entryEdges = graph.edges.filter(
      (edge) =>
        graph.nodes.some((node) => node.id === edge.source) &&
        graph.nodes.some((node) => node.id === edge.target),
    ).length;
    if (renderedEdges !== entryEdges) {
      throw new Error(`Expected ${entryEdges} graph edges, got ${renderedEdges}`);
    }
  });

  await check("selection-and-relations", async () => {
    const first = page.locator(".memex-graph-node").first();
    await first.focus();
    await page.waitForFunction(
      (expected) =>
        document.querySelector("#memex-graph-context h3")?.textContent === expected,
      firstNode.title,
    );
    const expectedRelations = graph.edges.filter(
      (edge) => edge.source === firstNode.id || edge.target === firstNode.id,
    ).length;
    const renderedRelations = await page.locator(".ai-memex-graph-relationships > li").count();
    if (renderedRelations !== expectedRelations) {
      throw new Error(`Expected ${expectedRelations} relations, got ${renderedRelations}`);
    }
    const href = await page.locator(".ai-memex-graph-open").getAttribute("href");
    if (href !== firstNode.url) throw new Error(`Wrong node URL: ${href}`);
  });

  await check("zoom-reset", async () => {
    await page.locator('[data-graph-action="zoom-in"]').click();
    await page.waitForFunction(
      () => Number(document.querySelector("#memex-graph")?.dataset.zoom) > 1.1,
    );
    await page.locator('[data-graph-action="reset"]').click();
    await page.waitForFunction(
      () => document.querySelector("#memex-graph")?.dataset.selectedNode === ""
        && Number(document.querySelector("#memex-graph")?.dataset.zoom ?? 1) <= 1.01,
    );
  });

  await check("drag-and-pan", async () => {
    const svg = page.locator("#memex-graph svg");
    await svg.scrollIntoViewIfNeeded();
    const node = page.locator(".memex-graph-node").first();
    const beforeNode = await node.getAttribute("transform");
    const nodeBox = await node.boundingBox();
    if (!nodeBox) throw new Error("Graph node has no box");
    await page.mouse.move(nodeBox.x + nodeBox.width / 2, nodeBox.y + nodeBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(nodeBox.x + nodeBox.width / 2 + 35, nodeBox.y + nodeBox.height / 2 + 20, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(100);
    if ((await node.getAttribute("transform")) === beforeNode) {
      throw new Error("Dragging did not move the node");
    }

    const graphLayer = svg.locator(":scope > g").first();
    const beforeLayer = await graphLayer.getAttribute("transform");
    const svgBox = await svg.boundingBox();
    if (!svgBox) throw new Error("Graph SVG has no box");
    await page.mouse.move(svgBox.x + 30, svgBox.y + 30);
    await page.mouse.down();
    await page.mouse.move(svgBox.x + 80, svgBox.y + 70, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(100);
    if ((await graphLayer.getAttribute("transform")) === beforeLayer) {
      throw new Error("Dragging the background did not pan the graph");
    }
  });

  await check("keyboard-list", async () => {
    const disclosure = page.locator("#memex-graph-list");
    if ((await disclosure.getAttribute("open")) === null) {
      await disclosure.locator("summary").click();
    }
    const listLinks = disclosure.locator("a[href]");
    if ((await listLinks.count()) !== graph.nodes.length) {
      throw new Error("Keyboard list does not contain every graph entry");
    }
    const link = listLinks.first();
    await link.focus();
    const title = await link.textContent();
    await page.waitForFunction(
      (expected) =>
        document.querySelector("#memex-graph-context h3")?.textContent === expected,
      title.trim(),
    );
  });

  await page.screenshot({
    path: path.join(out, `candidate-${engineName}-memex-graph-selected.png`),
    fullPage: false,
  });
  await check("node-navigation", async () => {
    const first = page.locator(".memex-graph-node").first();
    await first.focus();
    await first.evaluate((element) =>
      element.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );
    await page.waitForURL(`${server.origin}${firstNode.url}`, { timeout: 10_000 });
  });
  await context.close();

  const noJsContext = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  await noJsContext.route("**/*", routeBlocker(server.origin));
  const noJsPage = await noJsContext.newPage();
  try {
    await noJsPage.goto(`${server.origin}/resources/ai-memex/`, { waitUntil: "load" });
    const entries = noJsPage.locator("#memex-entry-list > li");
    if ((await entries.count()) !== graph.nodes.length) {
      throw new Error("No-JS index did not render every entry");
    }
    const hidden = await entries.evaluateAll((nodes) =>
      nodes.filter((node) => node.hidden).length,
    );
    if (hidden) throw new Error(`No-JS index hid ${hidden} entries`);
    await noJsPage.goto(`${server.origin}/resources/ai-memex/graph/`, { waitUntil: "load" });
    await noJsPage.locator("#memex-graph-list summary").click();
    if ((await noJsPage.locator("#memex-graph-list a[href]").count()) !== graph.nodes.length) {
      throw new Error("No-JS graph list did not render every entry");
    }
    addResult({
      site: "candidate",
      engine: engineName,
      viewport: "390x844-no-js",
      route: "/resources/ai-memex/graph/",
      check: "memex-no-js-list",
      status: "PASS",
    });
  } catch (error) {
    await noJsPage.screenshot({
      path: path.join(out, `FAIL-candidate-${engineName}-memex-no-js.png`),
      fullPage: false,
    }).catch(() => {});
    addResult({
      site: "candidate",
      engine: engineName,
      viewport: "390x844-no-js",
      route: "/resources/ai-memex/graph/",
      check: "memex-no-js-list",
      status: "FAIL",
      error: String(error),
    });
  }
  await noJsContext.close();
}

async function checkCandidateSpecialized(browser, engineName, server, config, addResult) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
    colorScheme: "light",
  });
  await context.route("**/*", routeBlocker(server.origin));
  const page = await context.newPage();
  const candidateRoute = (name) => config.routes[name];

  async function record(name, action) {
    try {
      await action();
      addResult({
        site: "candidate",
        engine: engineName,
        viewport: "390x844",
        check: `specialized-${name}`,
        status: "PASS",
      });
    } catch (error) {
      addResult({
        site: "candidate",
        engine: engineName,
        viewport: "390x844",
        check: `specialized-${name}`,
        status: "FAIL",
        error: String(error),
      });
    }
  }

  try {
    await record("directory-keyboard-search", async () => {
      await page.goto(`${server.origin}${candidateRoute("directory")}`, { waitUntil: "load" });
      await page.waitForFunction(() => {
        const loading = document.getElementById("directory-loading");
        return loading && loading.hidden;
      });
      const input = page.locator("#directory-search-input");
      await input.focus();
      await input.fill("feed");
      await page.waitForTimeout(450);
      if ((await page.locator("#directory-results .directory-result-card").count()) === 0) {
        throw new Error("Directory search returned no rendered cards");
      }
      await input.press("Escape");
      if (await page.locator("#directory-browse").getAttribute("hidden")) {
        throw new Error("Directory Escape did not restore browse controls");
      }
      await page.locator("#directory-filter-all").focus();
      await page.keyboard.press("Tab");
      if (!(await page.locator("#directory-filters input:focus").count())) {
        throw new Error("Directory filters are not keyboard reachable");
      }
    });

    await record("search-fuse-filter", async () => {
      await page.goto(`${server.origin}${candidateRoute("search")}`, { waitUntil: "load" });
      await page.waitForFunction(() => {
        const loading = document.getElementById("loading");
        return loading && getComputedStyle(loading).display === "none";
      });
      const input = page.locator("#search-input");
      await input.fill("RSS");
      await page.waitForTimeout(450);
      if ((await page.locator("#results-list .search-result").count()) === 0) {
        throw new Error("Site search returned no Fuse records");
      }
      await page.locator('#search-filters input[value="posts"]').check();
      if (!(await page.locator("#search-filters").isVisible())) {
        throw new Error("Search filters disappeared after use");
      }
      await input.focus();
      await input.press("Escape");
      if (!(await page.locator("#search-input:focus").count())
          && (await page.locator(":focus").count())) {
        throw new Error("Search Escape left a keyboard trap");
      }
    });

    await record("travel-map-local-double", async () => {
      await page.goto(`${server.origin}${candidateRoute("travel-guide")}`, { waitUntil: "load" });
      await page.waitForFunction(() => Number(globalThis.__leafletMarkerCount) > 0);
      if ((await page.locator(".travel-place-card").count()) === 0) {
        throw new Error("Travel recommendations were not rendered");
      }
      if ((await page.locator(".travel-downloads a[download]").count()) !== 2) {
        throw new Error("Travel page did not preserve both GPX downloads");
      }
    });

    await record("collection-detail-controls", async () => {
      for (const route of [candidateRoute("album"), candidateRoute("playlist")]) {
        await page.goto(`${server.origin}${route}`, { waitUntil: "load" });
        if ((await page.locator(".content-detail__footer .content-actions-toolbar").count()) !== 1) {
          throw new Error(`Collection detail action toolbar contract failed: ${route}`);
        }
        if ((await page.locator(".content-detail__footer .response-form").count()) !== 1) {
          throw new Error(`Collection detail Webmention form count changed: ${route}`);
        }
      }
    });

    await record("subscribe-native-disclosure-keyboard", async () => {
      await page.goto(`${server.origin}${candidateRoute("subscribe")}`, { waitUntil: "load" });
      const summary = page.locator(".subscription-hub details > summary");
      await summary.focus();
      await page.keyboard.press("Enter");
      if ((await summary.locator("..").getAttribute("open")) === null) {
        throw new Error("Subscribe disclosure did not open from the keyboard");
      }
      await page.keyboard.press("Enter");
      if ((await summary.locator("..").getAttribute("open")) !== null) {
        throw new Error("Subscribe disclosure did not close from the keyboard");
      }
    });

    await record("download-artifact-mime", async () => {
      const artifacts = [
        ["/feed/index.opml", "text/x-opml"],
        ["/directory/index.json", "application/json"],
        ["/radio/OnlineRadioPlaylist.m3u", "audio/x-mpegurl"],
        ["/collections/travel/chicago-favorites/chicago-favorites.gpx", "application/gpx+xml"],
      ];
      for (const [route, expectedMime] of artifacts) {
        const response = await page.request.get(`${server.origin}${route}`);
        if (!response.ok()) throw new Error(`Artifact request failed: ${route}`);
        const mime = response.headers()["content-type"]?.split(";")[0];
        if (mime !== expectedMime) {
          throw new Error(`Unexpected MIME for ${route}: ${mime}`);
        }
        if ((await response.body()).length === 0) throw new Error(`Empty artifact: ${route}`);
      }
    });
  } finally {
    await context.close();
  }
}

async function checkSpecializedNoJs(browser, engineName, server, config, addResult) {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  await context.route("**/*", routeBlocker(server.origin));
  const page = await context.newPage();
  const checks = [
    ["directory", config.routes.directory, ".directory-browse-card", 1],
    ["subscribe", config.routes.subscribe, 'a[href="/feed/index.opml"]', 1],
    ["search", config.routes.search, "#search-input", 1],
    ["tag", config.routes.tag, ".tag-page", 1],
    ["blogroll", config.routes.blogroll, ".roll-list", 1],
    ["podroll", config.routes.podroll, ".roll-list", 1],
    ["forums", config.routes.forums, ".roll-list", 1],
    ["youtube-roll", config.routes["youtube-roll"], ".roll-list", 1],
    ["ai-starter-pack", config.routes["ai-starter-pack"], ".roll-list", 1],
    ["read-later", config.routes["read-later"], ".specialized-list", 1],
    ["radio", config.routes.radio, 'a[href="/radio/OnlineRadioPlaylist.m3u"]', 1],
    ["travel", config.routes["travel-guide"], ".travel-downloads a[download]", 2],
    ["marketplace", config.routes.marketplace, ".marketplace-card", 1],
    ["album", config.routes.album, ".album-content, .album-gallery", 1],
    ["playlist", config.routes.playlist, ".playlist-content", 1],
    ["collections", config.routes.collections, ".specialized-content-collections", 1],
    ["starter-packs", config.routes["starter-packs"], ".specialized-content-starter-packs", 1],
    ["travel-guides", config.routes["travel-guides"], ".specialized-content-travel-guides", 1],
    ["uses", config.routes.uses, ".specialized-content-uses", 1],
    ["tools", config.routes.tools, ".specialized-content-tools", 1],
    ["colophon", config.routes.colophon, ".specialized-content-colophon", 1],
    ["resume", config.routes.resume, ".resume-container", 1],
    ["events", config.routes.events, ".events-table", 1],
  ];

  try {
    for (const [name, route, selector, minimum] of checks) {
      try {
        await page.goto(`${server.origin}${route}`, { waitUntil: "load" });
        const count = await page.locator(selector).count();
        if (count < minimum) throw new Error(`Missing no-JS content: ${selector}`);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth + 2,
        );
        if (overflow) throw new Error(`Horizontal overflow without JavaScript: ${route}`);
        addResult({
          site: "candidate",
          engine: engineName,
          viewport: "390x844-no-js",
          route,
          check: `no-js-${name}`,
          status: "PASS",
        });
      } catch (error) {
        addResult({
          site: "candidate",
          engine: engineName,
          viewport: "390x844-no-js",
          route,
          check: `no-js-${name}`,
          status: "FAIL",
          error: String(error),
        });
      }
    }
  } finally {
    await context.close();
  }
}

async function checkSpecializedOffline(browser, engineName, server, config, addResult) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "allow",
  });
  await context.route("**/*", routeBlocker(server.origin));
  const page = await context.newPage();
  try {
    await page.goto(`${server.origin}${config.routes.directory}`, { waitUntil: "load" });
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.reload({ waitUntil: "load" });
    await page.goto(`${server.origin}${config.routes.subscribe}`, { waitUntil: "load" });
    await page.goto(`${server.origin}${config.routes.radio}`, { waitUntil: "load" });
    await page.goto(`${server.origin}${config.routes.directory}`, { waitUntil: "load" });
    await page.waitForFunction(() => {
      const loading = document.getElementById("directory-loading");
      return loading && loading.hidden;
    });

    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      if (!registration.active) throw new Error("No active service worker");
      const cacheNames = await caches.keys();
      const cacheName = cacheNames.find((name) => name.startsWith("luisquintanilla-"));
      if (!cacheName) throw new Error("No PWA cache was created");
      const cache = await caches.open(cacheName);
      await cache.addAll([
        "/feed/",
        "/radio/",
        "/directory/",
        "/directory/index.json",
      ]);
    });

    await context.setOffline(true);
    const cachedResponses = await page.evaluate(async () => {
      const routes = [
        "/feed/",
        "/radio/",
        "/directory/",
        "/directory/index.json",
      ];
      return Object.fromEntries(
        await Promise.all(
          routes.map(async (route) => {
            try {
              const response = await caches.match(route);
              return [route, Boolean(response?.ok)];
            } catch {
              return [route, false];
            }
          }),
        ),
      );
    });
    const uncached = Object.entries(cachedResponses)
      .filter(([, ok]) => !ok)
      .map(([route]) => route);
    if (uncached.length) {
      throw new Error(`Specialized PWA cache misses: ${uncached.join(", ")}`);
    }
    const input = page.locator("#directory-search-input");
    await input.fill("feed");
    await page.waitForTimeout(450);
    if ((await page.locator("#directory-results .directory-result-card").count()) === 0) {
      throw new Error("Cached directory index was unavailable offline");
    }
    addResult({
      site: "candidate",
      engine: engineName,
      viewport: "390x844-offline",
      check: "specialized-offline-cache",
      status: "PASS",
    });
  } catch (error) {
    addResult({
      site: "candidate",
      engine: engineName,
      viewport: "390x844-offline",
      check: "specialized-offline-cache",
      status: "FAIL",
      error: String(error),
    });
  } finally {
    await context.setOffline(false);
    await context.close();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(await fs.readFile(args.fixtures, "utf8"));
  if (!/^[0-9a-f]{40}$/i.test(config.baseline_sha ?? "")) {
    throw new Error("Fixture manifest must contain the 40-character B0 SHA");
  }
  const results = [];
  const out = path.resolve(args.out);
  await fs.mkdir(out, { recursive: true });
  const baselineServer = await serve(path.resolve(args.baseline));
  const candidateServer = await serve(path.resolve(args.candidate));
  const graph = JSON.parse(
    await fs.readFile(
      path.join(path.resolve(args.candidate), "resources", "ai-memex", "graph.json"),
      "utf8",
    ),
  );

  function addResult(result) {
    results.push(result);
  }

  try {
    if (!selectedEngines.length) {
      throw new Error(`No supported browser engines matched BROWSER_ENGINES`);
    }
    for (const [engineName, browserType] of selectedEngines) {
      let browser;
      try {
        browser = await browserType.launch({ headless: true });
      } catch (error) {
        addResult({
          engine: engineName,
          check: "launch",
          status: "NOT RUN",
          error: String(error),
        });
        continue;
      }
      try {
        for (const [site, server] of [
          ["baseline", baselineServer],
          ["candidate", candidateServer],
        ]) {
          for (const viewport of viewports) {
            const label = `${viewport[0]}x${viewport[1]}`;
            const context = await browser.newContext({
              viewport: { width: viewport[0], height: viewport[1] },
              serviceWorkers: "block",
              colorScheme: "dark",
            });
            await context.route("**/*", routeBlocker(server.origin));
            const page = await context.newPage();
            const pageErrors = [];
            const failedRequests = [];
            page.on("pageerror", (error) => pageErrors.push(String(error)));
            page.on("response", (response) => {
              if (
                response.url().startsWith(`${server.origin}/`) &&
                response.status() >= 400
              ) {
                failedRequests.push([response.status(), response.url()]);
              }
            });

            for (const [key, route] of Object.entries(config.routes)) {
              if (!route.endsWith("/") && !route.endsWith(".html")) continue;
              try {
                const response = await page.goto(`${server.origin}${route}`, {
                  waitUntil: "load",
                  timeout: 30_000,
                });
                if (!response?.ok()) throw new Error(`HTTP failed: ${route}`);
                if (!(await page.title()).trim()) throw new Error(`No title: ${route}`);
                if (!(await page.locator("body").innerText()).trim()) {
                  throw new Error(`No body: ${route}`);
                }
                if (key === "memex-graph") {
                  await page.locator('#memex-graph[data-loaded="true"]').waitFor({
                    timeout: 30_000,
                  });
                }
                const overflow = await page.evaluate(
                  () => document.documentElement.scrollWidth > innerWidth + 2,
                );
                if (overflow) throw new Error(`Horizontal overflow: ${route}`);
                if (pageErrors.length) throw new Error(`Page errors: ${pageErrors}`);
                if (failedRequests.length) {
                  throw new Error(`Failed local requests: ${JSON.stringify(failedRequests)}`);
                }
                await page.screenshot({
                  path: path.join(out, `${site}-${engineName}-${label}-${key}.png`),
                  fullPage: false,
                });
                if (site === "candidate" && route === config.routes.home) {
                  await assertBrowseCardContract(page);
                  if (label === "390x844") {
                    await assertLazyBrowseType(page, "reviews", ".browse-review-metadata");
                    await assertLazyBrowseType(page, "media", ".browse-media");
                  }
                }
                addResult({ site, engine: engineName, viewport: label, route, check: key, status: "PASS" });
              } catch (error) {
                await page.screenshot({
                  path: path.join(out, `FAIL-${site}-${engineName}-${label}-${key}.png`),
                  fullPage: false,
                }).catch(() => {});
                addResult({
                  site,
                  engine: engineName,
                  viewport: label,
                  route,
                  check: key,
                  status: "FAIL",
                  error: String(error),
                  failed_requests: failedRequests.map(([status, url]) => ({
                    status,
                    url,
                  })),
                });
              } finally {
                pageErrors.length = 0;
                failedRequests.length = 0;
              }
            }
            await context.close();
          }

          if (site === "candidate") {
            for (const viewport of profileViewports) {
              for (const theme of ["light", "dark"]) {
                const label = `${engineName}-${viewport.label}-${theme}`;
                const context = await browser.newContext({
                  viewport: { width: viewport.width, height: viewport.height },
                  serviceWorkers: "block",
                  colorScheme: theme,
                });
                await context.route("**/*", routeBlocker(server.origin));
                const page = await context.newPage();
                try {
                  await page.goto(`${server.origin}${config.routes.home}`, {
                    waitUntil: "load",
                  });
                  const rootTheme = await page.locator("html").getAttribute("data-theme");
                  const bodyTheme = await page.locator("body").getAttribute("data-theme");
                  const lighting = theme === "light" ? "day" : "night";
                  if (rootTheme !== lighting || bodyTheme !== theme) {
                    throw new Error(
                      `Theme was not applied: expected ${lighting}/${theme}, got ${rootTheme}/${bodyTheme}`,
                    );
                  }

                  const home = page.locator("header.profile-masthead");
                  const homeText = await home.innerText();
                  for (const copy of [
                    "Hi, I'm Luis",
                    "Creator based in Chicago.",
                    "Interested in AI, open source, the open web, nature and the relationship between humanity and technology.",
                  ]) {
                    if (!homeText.includes(copy)) throw new Error(`Missing approved copy: ${copy}`);
                  }
                  const banner = home.locator("img.profile-masthead-image");
                  if ((await banner.count()) !== 1) throw new Error("Missing masthead image");
                  if (
                    (await banner.getAttribute("src")) !==
                    "/assets/images/redesign/monument-valley-mobile-480.jpg"
                  ) {
                    throw new Error("Masthead fallback is not the approved PR 01 asset");
                  }
                  const bannerState = await banner.evaluate((image) => ({
                    complete: image.complete,
                    currentSrc: image.currentSrc,
                    naturalWidth: image.naturalWidth,
                    objectFit: getComputedStyle(image).objectFit,
                  }));
                  if (
                    !bannerState.complete ||
                    bannerState.naturalWidth === 0 ||
                    !bannerState.currentSrc.includes("/assets/images/redesign/monument-valley-")
                  ) {
                    throw new Error("Masthead image did not load");
                  }
                  if (bannerState.objectFit !== "cover") {
                    throw new Error("Masthead image is not cropped with object-fit: cover");
                  }
                  const credit = home.locator("a.profile-masthead-credit");
                  if (
                    (await credit.count()) !== 1 ||
                    (await credit.innerText()).trim() !== "Photo by Joseph Corl on Unsplash" ||
                    (await credit.getAttribute("href")) !==
                      "https://unsplash.com/photos/milky-way-over-monument-valley-buttes-BMhglVdk3lA" ||
                    !(await credit.isVisible())
                  ) {
                    throw new Error("Missing visible masthead credit");
                  }

                  const avatar = home.locator("details.avatar-flip .avatar-flip-image");
                  if ((await avatar.getAttribute("src")) !== "/avatar.png") {
                    throw new Error("Homepage does not display /avatar.png");
                  }
                  const avatarBox = await avatar.boundingBox();
                  if (
                    !avatarBox ||
                    Math.abs(avatarBox.width - viewport.avatarSize) > 0.5 ||
                    Math.abs(avatarBox.height - viewport.avatarSize) > 0.5
                  ) {
                    throw new Error(
                      `Unexpected avatar size at ${viewport.label}: ${JSON.stringify(avatarBox)}`,
                    );
                  }

                  const flip = home.locator("details.avatar-flip");
                  const summary = flip.locator("summary");
                  const beforeFlip = await flip.boundingBox();
                  const beforeMasthead = await home.boundingBox();
                  await summary.focus();
                  await page.keyboard.press("Enter");
                  if ((await flip.getAttribute("open")) === null) {
                    throw new Error("Avatar QR did not open from the keyboard");
                  }
                  const afterFlip = await flip.boundingBox();
                  const afterMasthead = await home.boundingBox();
                  if (
                    !beforeFlip ||
                    !afterFlip ||
                    !beforeMasthead ||
                    !afterMasthead ||
                    Math.abs(beforeFlip.width - afterFlip.width) > 0.5 ||
                    Math.abs(beforeFlip.height - afterFlip.height) > 0.5 ||
                    Math.abs(beforeMasthead.height - afterMasthead.height) > 0.5
                  ) {
                    throw new Error("Avatar flip reflowed the masthead");
                  }
                  await page.keyboard.press("Space");
                  if ((await flip.getAttribute("open")) !== null) {
                    throw new Error("Avatar QR did not close from the keyboard");
                  }

                  await page.goto(`${server.origin}${config.routes.about}`, {
                    waitUntil: "load",
                  });
                  const aboutAvatar = page.locator(".about-page .profile-page-avatar");
                  if ((await aboutAvatar.getAttribute("src")) !== "/avatar.png") {
                    throw new Error("About page does not display /avatar.png");
                  }
                  const aboutAvatarState = await aboutAvatar.evaluate((image) => ({
                    borderRadius: getComputedStyle(image).borderRadius,
                    objectFit: getComputedStyle(image).objectFit,
                  }));
                  if (
                    aboutAvatarState.borderRadius === "0px" ||
                    aboutAvatarState.objectFit !== "cover"
                  ) {
                    throw new Error("About avatar is not compact and circular");
                  }
                  const aboutAvatarBox = await aboutAvatar.boundingBox();
                  if (
                    !aboutAvatarBox ||
                    Math.abs(aboutAvatarBox.width - viewport.avatarSize) > 0.5 ||
                    Math.abs(aboutAvatarBox.height - viewport.avatarSize) > 0.5
                  ) {
                    throw new Error(
                      `Unexpected About avatar size: ${JSON.stringify(aboutAvatarBox)}`,
                    );
                  }
                  const aboutText = await page.locator(".about-page").innerText();
                  for (const copy of [
                    "I'm Luis Quintanilla. I'm a creator based out of Chicago.",
                    "Currently at Microsoft working on Machine Learning and AI for .NET.",
                    "I'm passionate about:",
                  ]) {
                    if (!aboutText.includes(copy)) {
                      throw new Error(`About biography changed: ${copy}`);
                    }
                  }

                  await page.goto(`${server.origin}${config.routes.contact}`, {
                    waitUntil: "load",
                  });
                  const contact = page.locator(".contact-page");
                  const hrefs = await contact.locator("a[href]").evaluateAll((anchors) =>
                    anchors.map((anchor) => anchor.getAttribute("href")),
                  );
                  for (const destination of contactDestinations) {
                    if (!hrefs.includes(destination)) {
                      throw new Error(`Missing Contact destination: ${destination}`);
                    }
                  }
                  if ((await contact.locator("form").count()) !== 0) {
                    throw new Error("Unexpected fake Contact form");
                  }
                  const contactText = await contact.innerText();
                  if (contactText.includes("Explore")) {
                    throw new Error("Explore pseudo-breadcrumb leaked into Contact");
                  }
                  for (const path of contactDestinations.filter(
                    (destination) =>
                      destination.endsWith(".vcf") ||
                      destination.endsWith(".txt") ||
                      destination.endsWith(".png"),
                  )) {
                    const response = await page.request.get(`${server.origin}${path}`);
                    if (!response.ok()) throw new Error(`Missing Contact asset: ${path}`);
                  }

                  for (const route of [
                    config.routes.home,
                    config.routes.about,
                    config.routes.contact,
                  ]) {
                    await page.goto(`${server.origin}${route}`, { waitUntil: "load" });
                    const overflow = await page.evaluate(
                      () => document.documentElement.scrollWidth > innerWidth + 2,
                    );
                    if (overflow) throw new Error(`Profile overflow: ${route}`);
                  }
                  await page.screenshot({
                    path: path.join(out, `candidate-profile-${label}.png`),
                    fullPage: false,
                  });
                  addResult({
                    site,
                    engine: engineName,
                    viewport: `${viewport.width}x${viewport.height}-${theme}`,
                    check: "profile-pages",
                    status: "PASS",
                  });
                } catch (error) {
                  await page.screenshot({
                    path: path.join(out, `FAIL-candidate-profile-${label}.png`),
                    fullPage: false,
                  }).catch(() => {});
                  addResult({
                    site,
                    engine: engineName,
                    viewport: `${viewport.width}x${viewport.height}-${theme}`,
                    check: "profile-pages",
                    status: "FAIL",
                    error: String(error),
                  });
                } finally {
                  await context.close();
                }
              }
            }
          }

          const noJsContext = await browser.newContext({
            javaScriptEnabled: false,
            viewport: { width: 390, height: 844 },
            serviceWorkers: "block",
          });
          await noJsContext.route("**/*", routeBlocker(server.origin));
          const noJsPage = await noJsContext.newPage();
          try {
            await noJsPage.goto(`${server.origin}${config.routes.home}`, {
              waitUntil: "load",
            });
            const flip = noJsPage.locator(config.selectors.avatar_flip).first();
            if ((await flip.count()) !== 1) throw new Error("Missing native avatar disclosure");
            const summary = flip.locator("summary").first();
            const avatar = flip.locator(".avatar-flip-image");
            if ((await avatar.getAttribute("src")) !== "/avatar.png" && site === "candidate") {
              throw new Error("No-JS profile avatar is not /avatar.png");
            }
            const beforeFlip = await flip.boundingBox();
            await summary.focus();
            await noJsPage.keyboard.press("Enter");
            if ((await flip.getAttribute("open")) === null) {
              throw new Error("Native avatar QR did not open");
            }
            const afterFlip = await flip.boundingBox();
            if (
              site === "candidate" &&
              (!beforeFlip ||
                !afterFlip ||
                Math.abs(beforeFlip.width - afterFlip.width) > 0.5 ||
                Math.abs(beforeFlip.height - afterFlip.height) > 0.5)
            ) {
              throw new Error("No-JS avatar flip reflowed the masthead");
            }
            await noJsPage.keyboard.press("Space");
            if ((await flip.getAttribute("open")) !== null) {
              throw new Error("Native avatar QR did not close");
            }
            if (site === "candidate") {
              const initialCards = noJsPage.locator(".content-card.browse-card");
              if ((await initialCards.count()) !== 20) {
                throw new Error("No-JS homepage did not render 20 browse cards");
              }
              if (await initialCards.locator(".e-content").count()) {
                throw new Error("No-JS browse cards truncate e-content");
              }
              const cardQr = initialCards.locator(".qr-code-disclosure").first();
              await cardQr.locator("summary").click();
              if ((await cardQr.getAttribute("open")) === null) {
                throw new Error("No-JS browse QR did not open");
              }
              const loadOlder = noJsPage.locator("#loadMoreBtn");
              if ((await loadOlder.getAttribute("href")) !== "/timeline/all/page/2/") {
                throw new Error("No-JS homepage does not expose static pagination");
              }
              await loadOlder.click();
              await noJsPage.waitForLoadState("load");
              if ((await noJsPage.locator(".content-card").count()) !== 100) {
                throw new Error("No-JS older page did not render 100 items");
              }
              await noJsPage.locator('.filter-btn[data-filter="featured"]').click();
              await noJsPage.waitForLoadState("load");
              if ((await noJsPage.locator(".content-card").count()) !== 5) {
                throw new Error("No-JS Featured route did not render configured items");
              }
            }
            if (
              await noJsPage.evaluate(
                () => document.documentElement.scrollWidth > innerWidth + 2,
              )
            ) {
              throw new Error("Horizontal overflow without JavaScript");
            }
            addResult({
              site,
              engine: engineName,
              viewport: "390x844-no-js",
              check: "native-avatar-qr",
              status: "PASS",
            });
          } catch (error) {
            addResult({
              site,
              engine: engineName,
              viewport: "390x844-no-js",
              check: "native-avatar-qr",
              status: "FAIL",
              error: String(error),
            });
          }
          if (site === "candidate") {
            try {
              await noJsPage.goto(`${server.origin}${config.routes.article}`, {
                waitUntil: "load",
              });
              const qr = noJsPage.locator(config.selectors.qr).first();
              if ((await qr.count()) !== 1) throw new Error("Missing detail QR disclosure");
              const summary = qr.locator("summary").first();
              await summary.click();
              if ((await qr.getAttribute("open")) === null) {
                throw new Error("Detail QR disclosure did not open without JavaScript");
              }
              await summary.click();
              if ((await qr.getAttribute("open")) !== null) {
                throw new Error("Detail QR disclosure did not close without JavaScript");
              }
              addResult({
                site,
                engine: engineName,
                viewport: "390x844-no-js",
                route: config.routes.article,
                check: "detail-native-actions",
                status: "PASS",
              });
            } catch (error) {
              addResult({
                site,
                engine: engineName,
                viewport: "390x844-no-js",
                route: config.routes.article,
                check: "detail-native-actions",
                status: "FAIL",
                error: String(error),
              });
            }
          }
          await noJsContext.close();

          if (site === "candidate") {
            const detailContext = await browser.newContext({
              viewport: { width: 512, height: 384 },
              deviceScaleFactor: 2,
              serviceWorkers: "block",
              colorScheme: "dark",
            });
            await detailContext.route("**/*", routeBlocker(server.origin));
            const detailPage = await detailContext.newPage();
            try {
              await detailPage.goto(`${server.origin}${config.routes.article}`, {
                waitUntil: "load",
              });
              await detailPage.evaluate(() => document.fonts.ready);
              const detailSidebar = detailPage.locator(".desert-nav");
              if (
                (await detailSidebar.count()) > 0 &&
                (await detailSidebar.evaluate((element) => getComputedStyle(element).display)) !== "none"
              ) {
                throw new Error("Detail page still shows the home sidebar");
              }
              const overflow = await detailPage.evaluate(
                () => document.documentElement.scrollWidth > innerWidth + 2,
              );
              if (overflow) throw new Error("Horizontal overflow at 200% zoom");
              await detailPage.screenshot({
                path: path.join(out, `candidate-${engineName}-200-percent-article.png`),
                fullPage: false,
              });
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768-200-percent",
                route: config.routes.article,
                check: "reflow-200-percent",
                status: "PASS",
              });
            } catch (error) {
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768-200-percent",
                route: config.routes.article,
                check: "reflow-200-percent",
                status: "FAIL",
                error: String(error),
              });
            }
            try {
              await detailPage.setViewportSize({ width: 1024, height: 768 });
              await detailPage.goto(`${server.origin}${config.routes["media-detail"]}`, {
                waitUntil: "load",
              });
              const gallery = await detailPage.evaluate(() => {
                const items = [...document.querySelectorAll(".custom-media-item")];
                return {
                  count: items.length,
                  captions: items.filter((item) => item.querySelector("figcaption")).length,
                  missingSources: items
                    .flatMap((item) => [...item.querySelectorAll("img, audio, video")])
                    .filter((media) => !media.getAttribute("src"))
                    .length,
                  badFit: items
                    .flatMap((item) => [...item.querySelectorAll("img")])
                    .filter((image) => getComputedStyle(image).objectFit !== "contain")
                    .length,
                  missingControls: items
                    .flatMap((item) => [...item.querySelectorAll("audio, video")])
                    .filter((media) => !media.hasAttribute("controls"))
                    .length,
                };
              });
              if (gallery.count < 2) throw new Error("Media gallery lost authored assets");
              if (gallery.captions === 0) throw new Error("Media gallery lost captions");
              if (gallery.missingSources > 0) {
                throw new Error("Media gallery lost an image source");
              }
              if (gallery.badFit > 0) {
                throw new Error("Media gallery no longer preserves image dimensions");
              }
              if (gallery.missingControls > 0) {
                throw new Error("Media gallery lost playback controls");
              }
              await detailPage.screenshot({
                path: path.join(out, `candidate-${engineName}-media-gallery.png`),
                fullPage: false,
              });
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768",
                route: config.routes["media-detail"],
                check: "media-gallery-integrity",
                status: "PASS",
              });
            } catch (error) {
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768",
                route: config.routes["media-detail"],
                check: "media-gallery-integrity",
                status: "FAIL",
                error: String(error),
              });
            }
            await detailContext.close();

            const keyboardContext = await browser.newContext({
              viewport: { width: 1024, height: 768 },
              serviceWorkers: "block",
              colorScheme: "dark",
            });
            await keyboardContext.route("**/*", routeBlocker(server.origin));
            const keyboardPage = await keyboardContext.newPage();
            try {
              await keyboardPage.goto(`${server.origin}${config.routes.article}`, {
                waitUntil: "load",
              });
              let focusedQr = false;
              for (let tab = 0; tab < 160; tab += 1) {
                await keyboardPage.keyboard.press("Tab");
                focusedQr = await keyboardPage.evaluate(() =>
                  document.activeElement?.matches(
                    "details.qr-code-disclosure > summary",
                  ),
                );
                if (focusedQr) break;
              }
              if (!focusedQr) throw new Error("QR action is not reachable by keyboard");
              await keyboardPage.keyboard.press("Enter");
              if (
                (await keyboardPage
                  .locator(config.selectors.qr)
                  .first()
                  .getAttribute("open")) === null
              ) {
                throw new Error("QR disclosure did not open from keyboard");
              }
              await keyboardPage.keyboard.press("Enter");
              if (
                (await keyboardPage
                  .locator(config.selectors.qr)
                  .first()
                  .getAttribute("open")) !== null
              ) {
                throw new Error("QR disclosure did not close from keyboard");
              }
              await keyboardPage.screenshot({
                path: path.join(out, `candidate-${engineName}-keyboard-article.png`),
                fullPage: false,
              });
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768-keyboard",
                route: config.routes.article,
                check: "keyboard-actions",
                status: "PASS",
              });
            } catch (error) {
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768-keyboard",
                route: config.routes.article,
                check: "keyboard-actions",
                status: "FAIL",
                error: String(error),
              });
            }
            await keyboardContext.close();
            try {
              await checkCandidateSpecialized(
                browser,
                engineName,
                server,
                config,
                addResult,
              );
            } catch (error) {
              addResult({
                site: "candidate",
                engine: engineName,
                check: "specialized-interactions-suite",
                status: "FAIL",
                error: String(error),
              });
            }
            await checkSpecializedNoJs(
              browser,
              engineName,
              server,
              config,
              addResult,
            );
            await checkSpecializedOffline(
              browser,
              engineName,
              server,
              config,
              addResult,
            );
          }
        }
        try {
          await timelineInteractionChecks(
            browser,
            candidateServer,
            path.resolve(args.candidate),
            out,
            engineName,
          );
          addResult({
            site: "candidate",
            engine: engineName,
            check: "timeline-interactions",
            status: "PASS",
          });
        } catch (error) {
          addResult({
            site: "candidate",
            engine: engineName,
            check: "timeline-interactions",
            status: "FAIL",
            error: String(error),
          });
        }

        try {
          await runPostActionChecks({
            browser,
            engine: engineName,
            serverOrigin: candidateServer.origin,
            candidateRoot: path.resolve(args.candidate),
            homeRoute: config.routes.home,
            out: path.join(out, `post-actions-${engineName}`),
            addResult,
          });
        } catch (error) {
          addResult({
            site: "candidate",
            engine: engineName,
            viewport: "interaction",
            check: "post-action-suite",
            status: "FAIL",
            error: String(error),
          });
        }
        await checkMemexInteractions(
          browser,
          engineName,
          candidateServer,
          graph,
          out,
          addResult,
        );
      } finally {
        await browser.close();
      }
    }
  } finally {
    await baselineServer.close();
    await candidateServer.close();
  }

  const knownBaselineDefects = JSON.parse(
    await fs.readFile(
      new URL("./known-baseline-defects.json", import.meta.url),
      "utf8",
    ),
  );
  const report = {
    ...summarizeBrowserResults(results, knownBaselineDefects),
    baseline_sha: config.baseline_sha,
    results,
    scope:
      "Static B0 smoke plus cumulative profile, shared-action, chronology, content-detail, Memex, and specialized collection checks, including local doubles, no-JS, keyboard, mobile, and offline cache behavior. Hosting, accessibility, performance, physical QR scans, and production PWA behavior require later gates.",
  };
  await fs.writeFile(
    path.join(out, "report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(report.status, report.counts);
  process.exitCode = report.status === "PASS" ? 0 : 1;
}

main().catch(async (error) => {
  console.error("ERROR", error);
  process.exitCode = 1;
});
