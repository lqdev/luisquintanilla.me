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

async function assertBrowseBadgeGeometry(card, expectDate) {
  const geometry = await card.evaluate((node) => {
    const rect = (element) => {
      if (!element) return null;
      const { x, y, width, height, bottom } = element.getBoundingClientRect();
      return { x, y, width, height, bottom, centerX: x + width / 2 };
    };
    const date = node.querySelector(".publication-date");
    const firstBodyBlock = node.querySelector(".card-body")?.firstElementChild;
    return {
      card: rect(node),
      badge: rect(node.querySelector(".browse-type-marker")),
      date: date && getComputedStyle(date).display !== "none" ? rect(date) : null,
      firstBodyBlock: rect(firstBodyBlock),
      labelWhiteSpace: getComputedStyle(node.querySelector(".browse-type-label")).whiteSpace,
    };
  });
  const context = `id=${await card.getAttribute("id")} geometry=${JSON.stringify(geometry)}`;
  if (!geometry.badge?.width || !geometry.badge.height) {
    throw new Error(`Type badge is hidden or empty: ${context}`);
  }
  if (Math.abs(geometry.badge.centerX - geometry.card.centerX) > 1) {
    throw new Error(`Type badge is not centered on its card: ${context}`);
  }
  if (Math.abs(geometry.badge.y + geometry.badge.height / 2 - geometry.card.y) > 1.5) {
    throw new Error(`Type badge does not straddle the card edge: ${context}`);
  }
  if (geometry.labelWhiteSpace !== "nowrap") {
    throw new Error(`Type badge label can wrap: ${context}`);
  }
  if (expectDate) {
    if (!geometry.date) throw new Error(`Filtered card has no date: ${context}`);
    const badgeToDate = geometry.date.y - geometry.badge.bottom;
    const dateToBody = geometry.firstBodyBlock.y - geometry.date.bottom;
    if (Math.abs(geometry.date.x - geometry.firstBodyBlock.x) > 1) {
      throw new Error(`Date and content do not share an inset: ${context}`);
    }
    if (Math.abs(badgeToDate - 8) > 2 || dateToBody < -1 || dateToBody > 6) {
      throw new Error(`Filtered badge/date/content spacing is not compact: ${context}`);
    }
  } else {
    if (geometry.date) throw new Error(`All card repeats its grouped date: ${context}`);
    const badgeToBody = geometry.firstBodyBlock.y - geometry.badge.bottom;
    if (Math.abs(badgeToBody - 8) > 2) {
      throw new Error(`All badge-to-content spacing is not compact: ${context}`);
    }
  }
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
  for (const card of await cards.all()) {
    await assertBrowseBadgeGeometry(card, false);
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

  const decorativeCuration = await cards.evaluateAll((items) =>
    items.some((card) =>
      card.classList.contains("pinned-post") || card.querySelector(".pin-indicator"),
    ),
  );
  if (decorativeCuration) throw new Error("Pinned styling appeared outside the Featured surface");

  const noteIcon = page.locator('.browse-card[data-type="notes"] .browse-type-icon').first();
  if (!(await noteIcon.count()) || !(await noteIcon.textContent()).includes("\u{1F5D2}")) {
    throw new Error("Note cards do not use the lined-paper glyph");
  }

  const videos = page.locator('.browse-card[data-type="media"] .browse-media-video video');
  if (await videos.count()) {
    const videoProblems = await videos.evaluateAll((items) =>
      items.map((video) => {
        const card = video.closest(".browse-card");
        const title = card?.querySelector(".card-title");
        const caption = card?.querySelector(".browse-media-source");
        const problems = [];
        if (!video.hasAttribute("controls")) problems.push("native controls");
        if (!video.hasAttribute("playsinline")) problems.push("playsinline");
        if (video.getAttribute("preload") !== "none") problems.push("preload none");
        if (video.hasAttribute("autoplay")) problems.push("autoplay");
        if (!title || !(title.compareDocumentPosition(video) & Node.DOCUMENT_POSITION_FOLLOWING)) {
          problems.push("title before player");
        }
        if (!caption || !(video.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING)) {
          problems.push("caption after player");
        }
        return problems;
      }).flat(),
    );
    if (videoProblems.length) {
      throw new Error(`In-feed video contract failed: ${videoProblems.join(", ")}`);
    }
  }

  const thumbnails = await cards.locator(".browse-youtube-thumbnail").count();
  if (!thumbnails) throw new Error("No authored YouTube target thumbnail was rendered");
  const thumbnailProblems = await cards.evaluateAll((items) =>
    items.flatMap((card) =>
      [...card.querySelectorAll(".browse-youtube-thumbnail")].flatMap((image) => {
        const target = image.closest("a");
        const url = new URL(image.getAttribute("src"), location.href);
        const problems = [];
        if (!target?.href.includes("youtube.com/watch") && !target?.href.includes("youtu.be/")) {
          problems.push("thumbnail target");
        }
        if (url.protocol !== "https:" || !["img.youtube.com", "i.ytimg.com"].includes(url.hostname)) {
          problems.push("thumbnail origin");
        }
        if (image.getAttribute("referrerpolicy") !== "no-referrer") problems.push("referrer policy");
        if (image.getAttribute("loading") !== "lazy") problems.push("lazy loading");
        if (!card.querySelector(".browse-target-url")) problems.push("visible target URL");
        if (card.querySelector(".browse-target iframe, .browse-target video")) problems.push("embedded player");
        return problems;
      }),
    ),
  );
  if (thumbnailProblems.length) {
    throw new Error(`Authored YouTube thumbnail contract failed: ${JSON.stringify(thumbnailProblems)}`);
  }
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
  await assertBrowseBadgeGeometry(typedCard, true);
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
  const manifest = JSON.parse(
    await fs.readFile(path.join(candidateRoot, "timeline", "manifest.json"), "utf8"),
  );
  const allFilter = manifest.filters.find((filter) => filter.key === "all");
  assert(allFilter?.totalPages > 1, "All timeline must have a later page for boundary checks");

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
    const initialAddress = page.url();
    await page.evaluate(() => {
      window.__initialTimelineMastheadVideo =
        document.querySelector(".profile-masthead-video");
      window.__initialTimelineDocument = document;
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
    assert(page.url() === initialAddress, "Enhanced filter changed the address");
    assert(filteredUrl.searchParams.get("campaign") === "keep" && filteredUrl.hash === "#timeline",
      "Enhanced filter changed existing query or fragment state");
    assert(
      await page.evaluate(() => document === window.__initialTimelineDocument),
      "Enhanced filter replaced the main document",
    );
    assert(
      await page.evaluate(
        () => document.querySelector(".profile-masthead-video") === window.__initialTimelineMastheadVideo,
      ),
      "Enhanced filter replaced the masthead video",
    );
    assert(
      (await page.locator('.filter-btn[aria-current="page"]').count()) === 1,
      "Enhanced filter did not expose exactly one current filter",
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
    const restoredAddress = page.url();
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(
      () => document.querySelectorAll(".content-card").length === 60
        && document.querySelector(".unified-timeline")?.dataset.filter === "posts",
    );
    assert(
      page.url() === restoredAddress,
      "Reload did not restore the selected timeline while preserving the address",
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
    assert(
      await page.locator("#timelineEmpty").isVisible()
        && new URL(page.url()).searchParams.get("filter") === "not-a-real-filter",
      "Invalid filter did not retain the existing empty state and requested address",
    );

    const boundary = await page.evaluate(async (totalPages) => {
      const loadPage = async (pageNumber) => {
        const path = pageNumber === 1
          ? "/"
          : `/timeline/all/page/${pageNumber}/`;
        const response = await fetch(path, { headers: { Accept: "text/html" } });
        if (!response.ok) throw new Error(`Static timeline page request failed: ${path}`);
        return new DOMParser().parseFromString(await response.text(), "text/html");
      };
      for (let pageNumber = 1; pageNumber < totalPages; pageNumber += 1) {
        const [current, next] = await Promise.all([
          loadPage(pageNumber),
          loadPage(pageNumber + 1),
        ]);
        const currentItems = current.querySelectorAll("#timelineItems .content-card");
        const nextItems = next.querySelectorAll("#timelineItems .content-card");
        const lastDate = currentItems.item(currentItems.length - 1)?.dataset.dateKey;
        const firstDate = nextItems.item(0)?.dataset.dateKey;
        if (lastDate && lastDate === firstDate) {
          return { pageNumber, dateKey: lastDate };
        }
      }
      return null;
    }, allFilter.totalPages);
    assert(boundary, "All timeline data lacks a same-day page boundary");
    const { pageNumber: boundaryPage, dateKey: boundaryDate } = boundary;
    const boundaryPath = boundaryPage === 1
      ? "/"
      : `/timeline/all/page/${boundaryPage}/`;
    await page.goto(`${server.origin}${boundaryPath}`, { waitUntil: "load" });
    const staticPageFirstId = await page.locator(".content-card").first().getAttribute("id");
    await page.evaluate(() =>
      document.querySelector('.filter-btn[data-filter="notes"]').click(),
    );
    await page.waitForFunction(
      () => document.querySelector(".content-card")?.dataset.filterKey === "notes",
    );
    await page.goBack();
    await page.waitForFunction(({ id, pagePath }) =>
      document.querySelector(".content-card")?.id === id &&
      window.location.pathname === pagePath,
    { id: staticPageFirstId, pagePath: boundaryPath });
    await page.locator("#loadMoreSection").scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelectorAll(".content-card").length === 200);
    assert(
      (await page.locator(
        `.timeline-date-group[data-date-key="${boundaryDate}"]`,
      ).count()) === 1,
      "Same-day groups duplicated across an appended page boundary",
    );

    await page.goto(`${server.origin}/`, { waitUntil: "load" });
    const featuredStartUrl = page.url();
    await page.evaluate(() => {
      window.__featuredStartVideo = document.querySelector(".profile-masthead-video");
      window.__featuredStartDocument = document;
    });
    await page.locator('.filter-btn[data-filter="featured"]').click();
    await page.waitForFunction(
      () => document.querySelector(".unified-timeline")?.dataset.filter === "featured",
    );
    assert((await page.locator(".content-card").count()) === 5, "Expected five Featured items");
    assert(
      (await page.locator(".timeline-date-group").count()) === 0,
      "Featured was rendered as chronological date groups",
    );
    assert(
      (await page.locator(".publication-date:visible").count()) === 5,
      "Featured did not show a date on every item",
    );
    assert(
      page.url() === featuredStartUrl
        && await page.evaluate(
          () => document === window.__featuredStartDocument
            && document.querySelector(".profile-masthead-video") === window.__featuredStartVideo,
        ),
      "Featured transition navigated, changed the address, or replaced the masthead video",
    );
    await page.locator('.filter-btn[data-filter="posts"]').click();
    await page.waitForFunction(
      () => document.querySelector(".unified-timeline")?.dataset.filter === "posts",
    );
    await page.locator('.filter-btn[data-filter="featured"]').click();
    await page.waitForFunction(
      () => document.querySelector(".unified-timeline")?.dataset.filter === "featured",
    );
    assert(
      (await page.locator(".content-card").count()) === 5
        && page.url() === featuredStartUrl
        && await page.evaluate(() => document === window.__featuredStartDocument),
      "Posts-to-Featured filtering did not remain in place",
    );

    await page.goto(`${server.origin}/`, { waitUntil: "load" });
    assert(
      (await page.locator('.filter-btn[data-filter="album-collection"]').count()) === 0,
      "Albums still appear as a separate timeline filter",
    );
    await page.locator('.filter-btn[data-filter="media"]').click();
    await page.waitForFunction(
      () => document.querySelector(".unified-timeline")?.dataset.filter === "media" &&
        document.querySelectorAll("#timelineItems .content-card").length === 20,
    );
    const expectedMediaIds = await page.evaluate(async () => {
      const currentIds = [...document.querySelectorAll("#timelineItems .content-card")]
        .map((card) => card.id);
      const path = document.querySelector("#loadMoreBtn")?.href;
      if (!path) throw new Error("Missing static Media pagination link");
      const response = await fetch(path, { headers: { Accept: "text/html" } });
      if (!response.ok) throw new Error(`Static Media page request failed: ${response.status}`);
      const documentPage = new DOMParser().parseFromString(await response.text(), "text/html");
      const nextIds = [...documentPage.querySelectorAll("#timelineItems .content-card")]
        .map((card) => card.id);
      return [...currentIds, ...nextIds];
    });
    assert(expectedMediaIds.length > 20, "Media union does not exercise a second page");
    await page.locator("#loadMoreSection").scrollIntoViewIfNeeded();
    await page.waitForFunction(
      (count) => document.querySelectorAll("#timelineItems .content-card").length === count,
      expectedMediaIds.length,
    );
    const mediaCardIds = await page.locator("#timelineItems .content-card").evaluateAll((cards) =>
      cards.map((card) => card.id),
    );
    const albumCount = await page.locator('#timelineItems .content-card[data-type="album-collection"]').count();
    assert(
      JSON.stringify(mediaCardIds) === JSON.stringify(expectedMediaIds) && albumCount > 0,
      "Chronological Media pages do not retain album cards in sequence",
    );

    await page.goto(`${server.origin}/timeline/album-collection/page/1/`, { waitUntil: "load" });
    assert(
      (await page.locator(".unified-timeline").getAttribute("data-legacy-filter")) === "album-collection" &&
        (await page.locator(".content-filters .filter-context").innerText()) === "Albums" &&
        (await page.locator('.filter-btn[data-filter="album-collection"]').count()) === 0 &&
        (await page.locator(".content-card").count()) > 0 &&
        !(await page.locator("#timelineEmpty").isVisible()),
      "Legacy album timeline route was not retained without a duplicate filter",
    );

    await page.screenshot({
      path: path.join(out, `candidate-${engineName}-${label}-featured.png`),
      fullPage: false,
    });
    await context.close();
  }
}

async function assertTimelineTextWidths(page, desktop, context) {
  const result = await page.evaluate((isDesktop) => {
    const contentWidth = (element) => {
      const style = getComputedStyle(element);
      return element.clientWidth
        - Number.parseFloat(style.paddingLeft)
        - Number.parseFloat(style.paddingRight);
    };
    const samples = [];
    for (const excerpt of document.querySelectorAll(".browse-card .browse-excerpt")) {
      const available = contentWidth(excerpt.parentElement);
      samples.push({
        kind: "excerpt",
        actual: excerpt.getBoundingClientRect().width,
        available,
        hyphens: getComputedStyle(excerpt).hyphens,
        wordBreak: getComputedStyle(excerpt).wordBreak,
        overflowWrap: getComputedStyle(excerpt).overflowWrap,
      });
      if (!excerpt.matches("p")) {
        for (const paragraph of excerpt.querySelectorAll(":scope > p")) {
          samples.push({
            kind: "excerpt paragraph",
            actual: paragraph.getBoundingClientRect().width,
            available: contentWidth(excerpt),
            hyphens: getComputedStyle(paragraph).hyphens,
            wordBreak: getComputedStyle(paragraph).wordBreak,
            overflowWrap: getComputedStyle(paragraph).overflowWrap,
          });
        }
      }
    }

    const postBody = document.querySelector(".content-detail--post .content-prose--post");
    const postParagraphs = postBody
      ? [...postBody.querySelectorAll(":scope > p")].slice(0, 3).map((paragraph) => ({
          kind: "post paragraph",
          actual: paragraph.getBoundingClientRect().width,
          available: contentWidth(postBody),
          hyphens: getComputedStyle(paragraph).hyphens,
          wordBreak: getComputedStyle(paragraph).wordBreak,
          overflowWrap: getComputedStyle(paragraph).overflowWrap,
        }))
      : [];
    return {
      samples,
      postParagraphs,
      pageWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
    };
  }, desktop);

  assert(
    result.samples.length > 0 || result.postParagraphs.length > 0,
    `No text blocks to measure at ${context}`,
  );
  const textBlocks = [...result.samples, ...result.postParagraphs];
  for (const sample of textBlocks) {
    const widthError = Math.abs(sample.actual - sample.available);
    assert(
      desktop ? widthError <= 2 : sample.actual <= sample.available + 2,
      `${sample.kind} does not fit its text column at ${context}: ${JSON.stringify(sample)}`,
    );
    if (desktop) {
      assert(
        sample.hyphens === "manual"
          && sample.wordBreak === "normal"
          && sample.overflowWrap === "anywhere",
        `${sample.kind} has unexpected desktop wrapping styles at ${context}: ${JSON.stringify(sample)}`,
      );
    } else {
      assert(
        sample.hyphens === "auto",
        `${sample.kind} changed mobile hyphenation at ${context}: ${JSON.stringify(sample)}`,
      );
    }
  }
  assert(
    result.pageWidth <= result.viewportWidth + 2,
    `Text width check caused horizontal overflow at ${context}: ${JSON.stringify(result)}`,
  );
  return result;
}

async function timelinePaginationLayoutChecks(browser, server, candidateRoot, out, engineName, articleRoute) {
  await fs.mkdir(out, { recursive: true });
  const manifest = JSON.parse(
    await fs.readFile(path.join(candidateRoot, "timeline", "manifest.json"), "utf8"),
  );
  const postFilter = manifest.filters.find((filter) => filter.key === "posts");
  const noteFilter = manifest.filters.find((filter) => filter.key === "notes");
  const mediaFilter = manifest.filters.find((filter) => filter.key === "media");
  const allFilter = manifest.filters.find((filter) => filter.key === "all");
  assert(postFilter?.totalPages > 1, "Posts must have a later page for pagination checks");
  assert(noteFilter?.totalPages > 1, "Notes must have a later page for pagination checks");
  assert(mediaFilter?.totalItems > 20, "Media must exercise a partial final page");
  let duplicateDayPage = null;
  const boundaryContext = await browser.newContext({
    serviceWorkers: "block",
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  await boundaryContext.route("**/*", routeBlocker(server.origin));
  const boundaryProbe = await boundaryContext.newPage();
  try {
    await boundaryProbe.goto(`${server.origin}/`, { waitUntil: "load" });
    duplicateDayPage = await boundaryProbe.evaluate(async (totalPages) => {
      const loadPage = async (pageNumber) => {
        const path = pageNumber === 1
          ? "/"
          : `/timeline/all/page/${pageNumber}/`;
        const response = await fetch(path, {
          headers: { Accept: "text/html" },
        });
        if (!response.ok) throw new Error(`Static timeline page request failed: ${pageNumber}`);
        return new DOMParser().parseFromString(await response.text(), "text/html");
      };
      for (let pageNumber = 1; pageNumber < totalPages; pageNumber += 1) {
        const [current, next] = await Promise.all([
          loadPage(pageNumber),
          loadPage(pageNumber + 1),
        ]);
        const currentItems = current.querySelectorAll("#timelineItems .content-card");
        const nextItems = next.querySelectorAll("#timelineItems .content-card");
        const lastDate = currentItems.item(currentItems.length - 1)?.dataset.dateKey;
        const firstDate = nextItems.item(0)?.dataset.dateKey;
        if (lastDate && lastDate === firstDate) return pageNumber;
      }
      return null;
    }, allFilter.totalPages);
  } finally {
    await boundaryContext.close();
  }
  assert(duplicateDayPage, "All timeline data lacks a same-day page boundary");

  for (const viewport of [[1440, 900], [769, 900], [768, 900], [390, 844]]) {
    const [width, height] = viewport;
    const desktop = width > 768;
    const contextName = `${engineName} ${width}x${height}`;
    const context = await browser.newContext({
      viewport: { width, height },
      serviceWorkers: "block",
      colorScheme: "dark",
      reducedMotion: "reduce",
    });
    await context.route("**/*", routeBlocker(server.origin));
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const requestedPages = [];
    let stage = "open homepage";
    page.on("request", (request) => {
      if (/\/timeline\/(?:posts|notes|media)\/page\/\d+\/$/.test(request.url())) {
        requestedPages.push(new URL(request.url()).pathname);
      }
    });

    try {
      await page.goto(`${server.origin}/`, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      const initialAddress = page.url();
      await page.evaluate(() => {
        window.__paginationDocument = document;
      });
      await page.locator('.filter-btn[data-filter="posts"]').click();
      await page.waitForFunction(
        () => document.querySelector(".unified-timeline")?.dataset.filter === "posts"
          && document.querySelectorAll("#timelineItems .content-card").length === 20,
      );
      await assertTimelineTextWidths(page, desktop, `${contextName} Posts page 1`);
      if (desktop) {
        const paragraphs = await page.locator(".browse-card .browse-excerpt").evaluateAll((nodes) =>
          nodes.map((node) => {
            const rect = node.getBoundingClientRect();
            return { width: rect.width, height: rect.height, text: node.innerText };
          }),
        );
        assert(
          paragraphs.some((paragraph) => paragraph.width > 600),
          `Desktop excerpt remains narrow at ${contextName}: ${JSON.stringify(paragraphs.slice(0, 3))}`,
        );
      }
      assert(page.url() === initialAddress, `Filter click changed the address at ${contextName}`);
      assert(
        await page.evaluate(() => document === window.__paginationDocument),
        `Filter click navigated the document at ${contextName}`,
      );

      stage = "scroll to start automatic Posts pagination";
      const loadSection = page.locator("#loadMoreSection");
      await loadSection.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => document.querySelectorAll("#timelineItems .content-card").length === 40);
      await page.waitForTimeout(300);
      assert(
        (await page.locator("#timelineItems .content-card").count()) === 40
          && requestedPages.filter((url) => url.endsWith("posts/page/2/")).length === 1
          && !requestedPages.includes("/timeline/posts/page/3/"),
        `Automatic pagination did not stop after one batch at ${contextName}: ${JSON.stringify(requestedPages)}`,
      );
      await assertTimelineTextWidths(page, desktop, `${contextName} Posts page 2`);

      stage = "activate the manual Posts pagination";
      await page.locator("#loadMoreBtn").scrollIntoViewIfNeeded();
      if (width <= 768) await page.locator("#loadMoreBtn").focus();
      if (width <= 768) {
        await page.keyboard.press("Enter");
      } else {
        await page.locator("#loadMoreBtn").click();
      }
      await page.waitForFunction(() => document.querySelectorAll("#timelineItems .content-card").length === 60);
      const buttonGeometry = await page.evaluate(() => {
        const cards = [...document.querySelectorAll("#timelineItems .content-card")];
        const last = cards.at(-1);
        const newBatchFirst = cards[40];
        const button = document.querySelector("#loadMoreBtn");
        const lastRect = last.getBoundingClientRect();
        const firstRect = newBatchFirst.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        return {
          count: cards.length,
          opaque: cards.filter((card) =>
            Number.parseFloat(getComputedStyle(card).opacity) > 0.99,
          ).length,
          gap: buttonRect.top - lastRect.bottom,
          firstNewTop: firstRect.top,
          firstNewBottom: firstRect.bottom,
          viewportHeight: innerHeight,
          buttonHref: button.getAttribute("href"),
          buttonPage: button.dataset.page,
        };
      });
      assert(
        buttonGeometry.opaque === 60
          && buttonGeometry.gap >= 0
          && buttonGeometry.gap <= 80
          && buttonGeometry.firstNewTop < buttonGeometry.viewportHeight
          && buttonGeometry.firstNewBottom > 0
          && buttonGeometry.buttonHref === `/timeline/posts/page/4/`
          && buttonGeometry.buttonPage === "4",
        `Older batch is hidden, too far away, or incorrectly paged at ${contextName}: ${JSON.stringify(buttonGeometry)}`,
      );
      await assertTimelineTextWidths(page, desktop, `${contextName} Posts appended page`);
      await page.screenshot({
        path: path.join(out, `${engineName}-${width}x${height}-posts-appended.png`),
      });

      stage = "append the All timeline across a same-day boundary";
      const allPageRoute = duplicateDayPage === 1
        ? "/"
        : `/timeline/all/page/${duplicateDayPage}/`;
      await page.evaluate(() => history.replaceState(null, "", location.href));
      await page.goto(`${server.origin}${allPageRoute}`, {
        waitUntil: "load",
      });
      await page.locator("#loadMoreSection").scrollIntoViewIfNeeded();
      await page.waitForFunction(
        () => document.querySelectorAll("#timelineItems .content-card").length === 40,
      );
      const mergedDateGroups = await page.evaluate(() => {
        const cards = [...document.querySelectorAll("#timelineItems .content-card")];
        const priorDate = cards[19]?.dataset.dateKey;
        return {
          count: cards.length,
          opaque: cards.filter((card) =>
            Number.parseFloat(getComputedStyle(card).opacity) > 0.99,
          ).length,
          matchingGroups: document.querySelectorAll(
            `.timeline-date-group[data-date-key="${priorDate}"]`,
          ).length,
        };
      });
      assert(
        mergedDateGroups.count === 40
          && mergedDateGroups.opaque === 40
          && mergedDateGroups.matchingGroups === 1,
        `All timeline did not append visible cards without splitting the day group at ${contextName}: ${JSON.stringify(mergedDateGroups)}`,
      );

      stage = "measure full-post text";
      await page.goto(`${server.origin}${articleRoute}`, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      await assertTimelineTextWidths(page, desktop, `${contextName} full post`);

      for (const [route, filter, filterPages] of [
        ["/featured/", "posts", postFilter.totalPages],
        [`/timeline/posts/page/${postFilter.totalPages}/`, "notes", noteFilter.totalPages],
      ]) {
        stage = `restore ${filter} pagination from ${route}`;
        await page.goto(`${server.origin}${route}`, { waitUntil: "load" });
        assert(
          await page.locator("#loadMoreSection").isHidden()
            && (await page.locator("#loadMoreBtn").getAttribute("href")) === null
            && (await page.locator("#loadMoreBtn").getAttribute("data-page")) === null,
          `Exhausted route exposes an older destination at ${contextName} ${route}`,
        );
        await page.locator(`.filter-btn[data-filter="${filter}"]`).click();
        await page.waitForFunction(
          (filterKey) => document.querySelector(".unified-timeline")?.dataset.filter === filterKey
            && document.querySelectorAll("#timelineItems .content-card").length === 20,
          filter,
        );
        assert(
          (await page.locator("#loadMoreSection").isVisible())
            && (await page.locator("#loadMoreBtn").getAttribute("href")) === `/timeline/${filter}/page/2/`
            && (await page.locator("#loadMoreBtn").getAttribute("data-page")) === "2",
          `Filter change did not restore the older link at ${contextName} ${route}`,
        );
        await page.locator("#loadMoreSection").scrollIntoViewIfNeeded();
        await page.waitForFunction(
          () => document.querySelectorAll("#timelineItems .content-card").length === 40,
        );
        assert(filterPages > 1, `Destination filter has no next page: ${filter}`);
        await assertTimelineTextWidths(page, desktop, `${contextName} restored ${filter} page 2`);
      }

      stage = "finish the partial Media page";
      await page.goto(`${server.origin}/`, { waitUntil: "load" });
      await page.locator('.filter-btn[data-filter="media"]').click();
      await page.waitForFunction(
        () => document.querySelector(".unified-timeline")?.dataset.filter === "media"
          && document.querySelectorAll("#timelineItems .content-card").length === 20,
      );
      await page.locator("#loadMoreSection").scrollIntoViewIfNeeded();
      await page.waitForFunction(
        (totalItems) => document.querySelectorAll("#timelineItems .content-card").length === totalItems,
        mediaFilter.totalItems,
      );
      assert(
        await page.locator("#loadMoreSection").isHidden()
          && (await page.locator("#loadMoreBtn").getAttribute("href")) === null
          && (await page.locator("#loadMoreBtn").getAttribute("data-page")) === null,
        `Partial final page did not hide the older control at ${contextName}`,
      );
    } catch (error) {
      const state = await page.evaluate(() => ({
        url: location.href,
        filter: document.querySelector(".unified-timeline")?.dataset.filter,
        page: document.querySelector(".unified-timeline")?.dataset.page,
        totalPages: document.querySelector(".unified-timeline")?.dataset.totalPages,
        itemCount: document.querySelectorAll("#timelineItems .content-card").length,
        loadSection: document.querySelector("#loadMoreSection")?.outerHTML,
        status: document.querySelector("#timelineLoadStatus")?.textContent,
      })).catch(() => null);
      throw new Error(
        `${contextName} ${stage}: ${error.message}; state=${JSON.stringify(state)}; requests=${JSON.stringify(requestedPages)}`,
      );
    } finally {
      await context.close();
    }
  }

  const noJsContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    javaScriptEnabled: false,
    serviceWorkers: "block",
  });
  await noJsContext.route("**/*", routeBlocker(server.origin));
  const noJsPage = await noJsContext.newPage();
  try {
    await noJsPage.goto(`${server.origin}/timeline/posts/page/1/`);
    assert(
      (await noJsPage.locator("#loadMoreBtn").getAttribute("href")) === "/timeline/posts/page/2/",
      "No-JavaScript page 1 does not expose a static older-page link",
    );
    await noJsPage.locator("#loadMoreBtn").click();
    await noJsPage.waitForURL(`${server.origin}/timeline/posts/page/2/`);
    assert(
      (await noJsPage.locator(".content-card").count()) === 20,
      "No-JavaScript static older page did not render",
    );
    for (const route of [
      "/featured/",
      `/timeline/posts/page/${postFilter.totalPages}/`,
    ]) {
      await noJsPage.goto(`${server.origin}${route}`);
      assert(
        await noJsPage.locator("#loadMoreSection").isHidden()
          && (await noJsPage.locator("#loadMoreBtn").getAttribute("href")) === null
          && (await noJsPage.locator("#loadMoreBtn").getAttribute("data-page")) === null,
        `No-JavaScript exhausted route exposes an older link: ${route}`,
      );
    }
  } finally {
    await noJsContext.close();
  }
}

async function mediaPreviewChecks(browser, server) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: "block",
    colorScheme: "dark",
  });
  await context.route("**/*", routeBlocker(server.origin));

  const videoFixture = await fs.readFile(
    new URL("../fixtures/browse-video-test.mp4", import.meta.url),
  );
  const videoRequests = [];
  await context.route("https://cdn.lqdev.tech/files/videos/**", async (route) => {
    const range = route.request().headers().range;
    videoRequests.push(range || "");
    const match = range?.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      await route.fulfill({
        status: 200,
        contentType: "video/mp4",
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Length": String(videoFixture.length),
        },
        body: videoFixture,
      });
      return;
    }

    const suffixLength = match[1] ? null : Number(match[2]);
    const start = match[1]
      ? Number(match[1])
      : Math.max(0, videoFixture.length - suffixLength);
    const end = match[1] && match[2]
      ? Math.min(Number(match[2]), videoFixture.length - 1)
      : videoFixture.length - 1;
    if (start >= videoFixture.length || start > end) {
      await route.fulfill({
        status: 416,
        headers: { "Content-Range": `bytes */${videoFixture.length}` },
      });
      return;
    }
    const body = videoFixture.subarray(start, end + 1);
    await route.fulfill({
      status: 206,
      contentType: "video/mp4",
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Length": String(body.length),
        "Content-Range": `bytes ${start}-${end}/${videoFixture.length}`,
      },
      body,
    });
  });

  let thumbnailReferrer = null;
  await context.route(
    "https://img.youtube.com/vi/*/0.jpg",
    async (route) => {
      thumbnailReferrer = route.request().headers().referer || null;
      await route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"><rect width="32" height="18" fill="#456"/></svg>',
      });
    },
  );

  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  let stage = "load media timeline";
  try {
    await page.goto(`${server.origin}/timeline/media/page/1/`, { waitUntil: "load" });
    const imageSources = await page.locator(
      '.browse-card[data-type="media"] .browse-media-image img',
    ).evaluateAll((images) =>
      images.map((image) => {
        const source = image.src;
        image.loading = "eager";
        image.src = `data:image/svg+xml,${encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#456"/></svg>',
        )}`;
        return source;
      }),
    );
    assert(
      imageSources.every((source) => new URL(source).hostname === "cdn.lqdev.tech"),
      `Media photos do not use the expected image host: ${imageSources.join(", ")}`,
    );
    stage = "load media image fixtures";
    await page.waitForFunction(() =>
      [...document.querySelectorAll(
        '.browse-card[data-type="media"] .browse-media-image img',
      )].every((image) => image.complete && image.naturalWidth > 0),
    );
    const imageLayout = await page.locator(
      '.browse-card[data-type="media"] .browse-media-image img',
    ).evaluateAll((images) =>
      images.map((image) => ({
        fit: getComputedStyle(image).objectFit,
        width: image.getBoundingClientRect().width,
        height: image.getBoundingClientRect().height,
      })),
    );
    assert(imageLayout.length > 0, "Media timeline has no image cards to check");
    assert(
      imageLayout.every((image) => image.fit === "contain" && image.width > 0 && image.height > 0),
      `Media photos are cropped or have no layout box: ${JSON.stringify(imageLayout)}`,
    );

    const video = page.locator(
      '.browse-card[data-type="media"] .browse-media-video video',
    ).first();
    assert(await video.count(), "Media timeline has no in-feed video player");
    const videoSource = await video.evaluate((element) =>
      element.currentSrc || element.src || element.querySelector("source")?.src || "",
    );
    assert(
      videoSource.startsWith("https://cdn.lqdev.tech/files/videos/"),
      `Media timeline video does not use the expected CDN path: ${videoSource}`,
    );
    await video.scrollIntoViewIfNeeded();
    assert(videoRequests.length === 0, "Video source was requested before the user played it");
    const videoElement = await video.elementHandle();

    stage = "play native video";
    await videoElement.evaluate((element) => {
      element.muted = true;
      return element.play();
    });
    await page.waitForFunction(() => {
      const element = document.querySelector(
        '.browse-card[data-type="media"] .browse-media-video video',
      );
      return element && !element.paused && element.currentTime > 0.25 && element.readyState >= 2;
    });
    assert(videoRequests.length > 0, "Native player did not request the video when played");

    await videoElement.evaluate((element) => element.pause());
    await page.waitForFunction(() => document.querySelector(
      '.browse-card[data-type="media"] .browse-media-video video',
    )?.paused);
    stage = "seek native video";
    await videoElement.evaluate((element) => { element.currentTime = 1.5; });
    await page.waitForFunction(() => {
      const element = document.querySelector(
        '.browse-card[data-type="media"] .browse-media-video video',
      );
      return element && Math.abs(element.currentTime - 1.5) < 0.2;
    });

    await videoElement.evaluate((element) => element.play());
    stage = "pause native video when filtering";
    await page.waitForFunction(() => {
      const element = document.querySelector(
        '.browse-card[data-type="media"] .browse-media-video video',
      );
      return element && !element.paused;
    });
    await page.locator('.filter-btn[data-filter="posts"]').click();
    await page.waitForFunction(
      () => document.querySelector('.filter-btn[data-filter="posts"]').classList.contains("active"),
    );
    assert(await videoElement.evaluate((element) => element.paused), "Filtering away did not pause playback");

    stage = "load home timeline";
    await page.goto(`${server.origin}/`, { waitUntil: "load" });
    const thumbnail = page.locator(".browse-youtube-thumbnail").first();
    assert(await thumbnail.count(), "The authored YouTube thumbnail is missing from the browse feed");
    await thumbnail.scrollIntoViewIfNeeded();
    stage = "load authored YouTube thumbnail";
    await page.waitForFunction(
      () => document.querySelector(".browse-youtube-thumbnail")?.naturalWidth > 0,
    );
    assert(thumbnailReferrer === null, "YouTube thumbnail request sent a referrer");
    const thumbnailLink = thumbnail.locator("xpath=ancestor::a");
    const thumbnailHref = await thumbnailLink.getAttribute("href");
    await thumbnail.evaluate((image) => {
      image.src = new URL("/missing-thumbnail.jpg", image.src).href;
    });
    stage = "preserve video link after thumbnail failure";
    await page.waitForFunction(() => {
      const image = document.querySelector(".browse-youtube-thumbnail");
      return image?.complete && image.naturalWidth === 0;
    });
    assert(
      (await thumbnailLink.getAttribute("href")) === thumbnailHref &&
        thumbnailHref?.includes("youtube.com/watch"),
      "A failed YouTube thumbnail removed or changed its video link",
    );
  } catch (error) {
    throw new Error(`Failed to ${stage}: ${error}`);
  } finally {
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
  if (args.focus && !["media-preview", "post-actions", "timeline-pagination"].includes(args.focus)) {
    throw new Error(`Unsupported --focus value: ${args.focus}`);
  }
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

  if (args.focus) {
    if (args.focus === "timeline-pagination") {
      try {
        if (!selectedEngines.length) {
          throw new Error("No supported browser engines matched BROWSER_ENGINES");
        }
        for (const [engineName, browserType] of selectedEngines) {
          let browser;
          try {
            browser = await browserType.launch({ headless: true });
            await timelinePaginationLayoutChecks(
              browser,
              candidateServer,
              path.resolve(args.candidate),
              path.join(out, `timeline-pagination-${engineName}`),
              engineName,
              config.routes.article,
            );
            addResult({
              site: "candidate",
              engine: engineName,
              viewport: "1440x900, 769x900, 768x900, 390x844, no-js",
              check: "timeline-pagination-and-text-widths",
              status: "PASS",
            });
          } catch (error) {
            addResult({
              site: "candidate",
              engine: engineName,
              check: "timeline-pagination-and-text-widths",
              status: "FAIL",
              error: String(error),
            });
          } finally {
            await browser?.close();
          }
        }
      } finally {
        await baselineServer.close();
        await candidateServer.close();
      }
    } else {
      let browser;
      try {
        browser = await chromium.launch({ headless: true });
        if (args.focus === "media-preview") {
          await mediaPreviewChecks(browser, candidateServer);
          addResult({
            site: "candidate",
            engine: "chromium",
            viewport: "1280x900",
            check: "media-preview-playback-and-fallback",
            status: "PASS",
          });
        } else {
          await runPostActionChecks({
            browser,
            engine: "chromium",
            serverOrigin: candidateServer.origin,
            candidateRoot: path.resolve(args.candidate),
            homeRoute: config.routes.home,
            out: path.join(out, "post-actions-chromium"),
            addResult,
          });
        }
      } catch (error) {
        addResult({
          site: "candidate",
          engine: "chromium",
          viewport: "1280x900",
          check: args.focus,
          status: "FAIL",
          error: String(error),
        });
      } finally {
        await browser?.close();
        await baselineServer.close();
        await candidateServer.close();
      }
    }
  } else {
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

          if (site === "candidate" && engineName === "chromium") {
            try {
              await mediaPreviewChecks(browser, server);
              addResult({
                site,
                engine: engineName,
                viewport: "1280x900",
                route: "/",
                check: "media-preview-playback-and-layout",
                status: "PASS",
              });
            } catch (error) {
              addResult({
                site,
                engine: engineName,
                viewport: "1280x900",
                route: "/",
                check: "media-preview-playback-and-layout",
                status: "FAIL",
                error: String(error),
              });
            }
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
                  const banner = home.locator("video.profile-masthead-video");
                  if ((await banner.count()) !== 1) throw new Error("Missing masthead video");
                  const bannerState = await banner.evaluate((video) => {
                    const source = video.querySelector('source[type="video/mp4"]');
                    const fallback = video.querySelector("img.profile-masthead-image");
                    return {
                      poster: video.getAttribute("poster"),
                      source: source?.getAttribute("src"),
                      autoplay: video.hasAttribute("data-masthead-autoplay"),
                      controls: video.hasAttribute("controls"),
                      muted: video.hasAttribute("muted"),
                      loop: video.hasAttribute("loop"),
                      playsInline: video.hasAttribute("playsinline"),
                      preload: video.getAttribute("preload"),
                      ariaLabel: video.getAttribute("aria-label"),
                      objectFit: getComputedStyle(video).objectFit,
                      fallbackSrc: fallback?.getAttribute("src"),
                      fallbackAlt: fallback?.getAttribute("alt"),
                    };
                  });
                  if (
                    bannerState.poster !== "/assets/images/redesign/hero-galaxy-still.avif" ||
                    bannerState.source !== "/assets/images/redesign/hero-loop-galaxy.mp4" ||
                    bannerState.fallbackSrc !== bannerState.poster ||
                    !bannerState.fallbackAlt ||
                    !bannerState.autoplay ||
                    !bannerState.controls ||
                    !bannerState.muted ||
                    !bannerState.loop ||
                    !bannerState.playsInline ||
                    bannerState.preload !== "none" ||
                    !bannerState.ariaLabel
                  ) {
                    throw new Error(`Masthead video contract failed: ${JSON.stringify(bannerState)}`);
                  }
                  if (bannerState.objectFit !== "cover") {
                    throw new Error("Masthead video is not cropped with object-fit: cover");
                  }
                  const posterResponse = await page.request.get(
                    `${server.origin}${bannerState.poster}`,
                  );
                  if (!posterResponse.ok()) throw new Error("Masthead poster did not load");
                  const credit = home.locator("a.profile-masthead-credit");
                  if (await credit.count()) {
                    throw new Error("Homepage displays redundant attribution for its own video");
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
              const qrToggle = keyboardPage.locator("button.qr-code-toggle");
              if ((await qrToggle.getAttribute("aria-expanded")) !== "true") {
                throw new Error("Enhanced QR action did not open from keyboard");
              }
              await keyboardPage.keyboard.press("Enter");
              if ((await qrToggle.getAttribute("aria-expanded")) !== "false") {
                throw new Error("Enhanced QR action did not close from keyboard");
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
      args.focus === "media-preview"
        ? "Focused Chromium verification of media image containment, YouTube thumbnail referrer and link fallback, native video playback and seeking, and pause-on-filter behavior."
        : args.focus === "post-actions"
          ? "Focused Chromium verification of detail-page actions, sharing and clipboard fallbacks, QR generation and decoding, response forms, and no-JS behavior."
        : args.focus === "timeline-pagination"
          ? "Focused cross-engine verification of visible paged cards, static and enhanced older links, and responsive card and post text widths."
        : "Static B0 smoke plus cumulative profile, shared-action, chronology, content-detail, Memex, and specialized collection checks, including local doubles, no-JS, keyboard, mobile, and offline cache behavior. Hosting, accessibility, performance, physical QR scans, and production PWA behavior require later gates.",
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
