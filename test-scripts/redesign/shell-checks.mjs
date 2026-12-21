#!/usr/bin/env node

import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";
import sharp from "sharp";

const engines = { chromium, firefox, webkit };
const mimeTypes = {
  ".avif": "image/avif",
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".mp4": "video/mp4",
  ".svg": "image/svg+xml",
};

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    if (!key?.startsWith("--") || argv[index + 1] === undefined) {
      throw new Error(`Invalid argument near ${key ?? "end"}`);
    }
    args[key.slice(2)] = argv[index + 1];
  }
  for (const required of ["public", "fixtures", "out"]) {
    if (!args[required]) throw new Error(`Missing --${required}`);
  }
  return args;
}

async function resolveFile(root, urlPath) {
  const pathname = decodeURIComponent(new URL(urlPath, "http://local").pathname);
  const relative = pathname.replace(/^\/+/, "");
  const direct = path.resolve(root, relative);
  if (!direct.startsWith(path.resolve(root) + path.sep) && direct !== path.resolve(root)) {
    return null;
  }
  for (const candidate of [direct, path.join(direct, "index.html")]) {
    try {
      if ((await fs.stat(candidate)).isFile()) return candidate;
    } catch {
      // Try the next static resolution.
    }
  }
  return null;
}

async function serve(root) {
  const server = http.createServer(async (request, response) => {
    if (!["GET", "HEAD"].includes(request.method ?? "")) {
      response.writeHead(405).end();
      return;
    }
    const file = await resolveFile(root, request.url ?? "/");
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    const body = await fs.readFile(file);
    response.writeHead(200, {
      "content-type": mimeTypes[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "content-length": body.length,
    });
    response.end(request.method === "HEAD" ? undefined : body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function blockRequests(origin) {
  return async (route) => {
    const request = route.request();
    if (
      request.url().startsWith(`${origin}/`) ||
      request.url() === origin ||
      request.url().startsWith("data:")
    ) {
      if (["GET", "HEAD"].includes(request.method())) await route.continue();
      else await route.abort("blockedbyclient");
      return;
    }
    if (request.url().startsWith("https://cdn.jsdelivr.net/npm/mermaid/")) {
      await route.fulfill({ contentType: "text/javascript", body: "globalThis.mermaid={initialize(){}};" });
      return;
    }
    await route.abort("blockedbyclient");
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function colorChannels(color) {
  const rgb = color.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (rgb) return rgb.slice(1).map(Number);
  const hex = color.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    return [0, 2, 4].map((index) => Number.parseInt(hex[1].slice(index, index + 2), 16));
  }
  throw new Error(`Unsupported computed color: ${color}`);
}

function sameColor(first, second) {
  return colorChannels(first).join(",") === colorChannels(second).join(",");
}

function contrastRatio(first, second) {
  const luminance = (color) => {
    const [red, green, blue] = colorChannels(color).map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function relativeLuminance(red, green, blue) {
  const linear = (channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

async function assertLogoContrast(page, label) {
  const maskLogo = page.locator(".site-brand-mark:visible");
  const logo = (await maskLogo.count()) ? maskLogo : page.locator(".site-brand img:visible");
  assert(await logo.count() === 1, `${label} has no single visible brand mark`);
  const screenshot = await logo.screenshot();
  const { data, info } = await sharp(screenshot)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert(info.width >= 16 && info.height >= 16, `${label} brand mark is too small to inspect`);

  const background = [data[0], data[1], data[2]];
  const backgroundLuminance = relativeLuminance(...background);
  let contrastingPixels = 0;
  for (let offset = 0; offset < data.length; offset += 3) {
    const luminance = relativeLuminance(data[offset], data[offset + 1], data[offset + 2]);
    const ratio = (Math.max(luminance, backgroundLuminance) + 0.05) /
      (Math.min(luminance, backgroundLuminance) + 0.05);
    if (ratio >= 3) contrastingPixels += 1;
  }
  assert(contrastingPixels >= 8, `${label} brand mark has fewer than eight pixels at 3:1 contrast`);
}

async function contextFor(browser, origin, options = {}) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1440, height: 900 },
    ...options,
  });
  await context.route("**/*", blockRequests(origin));
  return context;
}

async function assertBrowseCardLayout(
  page,
  route,
  expectDate,
  card = page.locator(".browse-card").first(),
) {
  await card.waitFor();
  const geometry = await card.evaluate((node) => {
    const rect = (element) => {
      if (!element) return null;
      const { x, y, width, height, bottom } = element.getBoundingClientRect();
      return { x, y, width, height, right: x + width, bottom, centerX: x + width / 2 };
    };
    const badge = node.querySelector(".browse-type-marker");
    const label = node.querySelector(".browse-type-label");
    const date = node.querySelector(".publication-date");
    const body = node.querySelector(".card-body");
    const firstBodyBlock = body?.firstElementChild;
    const cardRect = rect(node);
    const badgeRect = rect(badge);
    const bodyRect = rect(firstBodyBlock);
    const dateRect = date && getComputedStyle(date).display !== "none" ? rect(date) : null;
    const border = getComputedStyle(node);
    const background = border.backgroundColor.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    const borderColor = border.borderTopColor.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    return {
      card: cardRect,
      badge: badgeRect,
      date: dateRect,
      firstBodyBlock: bodyRect,
      labelWhiteSpace: label && getComputedStyle(label).whiteSpace,
      borderWidth: border.borderTopWidth,
      borderStyle: border.borderTopStyle,
      borderDiffersFromFill: background && borderColor &&
        background.some((channel, index) => Math.abs(channel - borderColor[index]) > 3),
      id: node.id || node.dataset.url || node.dataset.type,
    };
  });
  const context = `${route} card=${geometry.id} viewport=${page.viewportSize()?.width}x${page.viewportSize()?.height} geometry=${JSON.stringify(geometry)}`;
  assert(geometry.badge?.width > 0 && geometry.badge.height > 0, `Type badge is hidden or empty: ${context}`);
  assert(
    Math.abs(geometry.badge.centerX - geometry.card.centerX) <= 1,
    `Type badge is not horizontally centered on its card: ${context}`,
  );
  assert(
    Math.abs(geometry.badge.y + geometry.badge.height / 2 - geometry.card.y) <= 1.5,
    `Type badge does not straddle the card's top edge: ${context}`,
  );
  assert(geometry.labelWhiteSpace === "nowrap", `Type label can wrap: ${context}`);
  assert(
    geometry.borderWidth === "1px" && geometry.borderStyle === "solid" && geometry.borderDiffersFromFill,
    `Browse card has no distinct one-pixel outline: ${context}`,
  );
  assert(geometry.firstBodyBlock, `Browse card has no body content to measure: ${context}`);

  if (expectDate) {
    assert(geometry.date, `Filtered card is missing its visible date: ${context}`);
    assert(
      Math.abs(geometry.date.x - geometry.firstBodyBlock.x) <= 1,
      `Publication date and card content do not share a left edge: ${context}`,
    );
    const badgeToDate = geometry.date.y - geometry.badge.bottom;
    const dateToBody = geometry.firstBodyBlock.y - geometry.date.bottom;
    assert(
      Math.abs(badgeToDate - 8) <= 2,
      `Badge-to-date spacing is ${badgeToDate}px, expected 8px: ${context}`,
    );
    assert(
      dateToBody >= -1 && dateToBody <= 6,
      `Date-to-content spacing is ${dateToBody}px, expected 0–4px: ${context}`,
    );
  } else {
    assert(!geometry.date, `All timeline card repeats its grouped date: ${context}`);
    const badgeToBody = geometry.firstBodyBlock.y - geometry.badge.bottom;
    assert(
      Math.abs(badgeToBody - 8) <= 2,
      `Badge-to-content spacing is ${badgeToBody}px, expected 8px: ${context}`,
    );
  }
}

async function assertSharedFeedColumn(page, route, width) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  const geometry = await page.evaluate(() => {
    const box = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { x: rect.x, width: rect.width, right: rect.right };
    };
    const wrapper = box(".content-wrapper:has(> .unified-timeline)");
    return {
      viewportWidth: document.documentElement.clientWidth,
      pageWidth: document.documentElement.scrollWidth,
      wrapper,
      masthead: box(".profile-masthead"),
      banner: box(".profile-masthead-banner"),
      video: box(".profile-masthead-video"),
      identity: box(".profile-masthead-identity"),
      filters: box(".content-filters"),
      card: box(".browse-card"),
      cardContent: (() => {
        const card = document
          .querySelector(".browse-card .browse-preview-image-block")
          ?.closest(".browse-card")
          ?? document.querySelector(".browse-card");
        const body = card?.querySelector(":scope > .card-body");
        if (!card || !body) return null;
        const cardRect = card.getBoundingClientRect();
        const bodyRect = body.getBoundingClientRect();
        const style = getComputedStyle(body);
        const contentLeft = bodyRect.left + Number.parseFloat(style.paddingLeft);
        const contentRight = bodyRect.right - Number.parseFloat(style.paddingRight);
        const controls = card.querySelector(".post-action-controls")?.getBoundingClientRect();
        return {
          left: contentLeft,
          right: contentRight,
          inset: contentLeft - cardRect.left,
          actionsLeft: controls?.left ?? null,
        };
      })(),
      previewImage: (() => {
        const image = document.querySelector(
          ".browse-card .browse-preview-image-block > .browse-preview-image",
        );
        if (!image) return null;
        const rect = image.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          maxWidth: getComputedStyle(image).maxWidth,
          contentLeft: (() => {
            const body = image.closest(".browse-card").querySelector(":scope > .card-body");
            const bodyRect = body.getBoundingClientRect();
            return bodyRect.left + Number.parseFloat(getComputedStyle(body).paddingLeft);
          })(),
        };
      })(),
      videoFit: document.querySelector(".profile-masthead-video")
        ? getComputedStyle(document.querySelector(".profile-masthead-video")).objectFit
        : null,
      videoCount: document.querySelectorAll(".profile-masthead video.profile-masthead-video").length,
      videoSource: document.querySelector(".profile-masthead-video source")?.getAttribute("src"),
      videoPoster: document.querySelector(".profile-masthead-video")?.getAttribute("poster"),
      hasOldBanner: document.querySelector(".profile-masthead-banner picture") !== null,
      hasExploreSidebar: document.querySelector(".home-explore-sidebar") !== null,
      exploreLink: [...document.querySelectorAll(".site-header-nav a")].some(
        (link) => link.getAttribute("href") === "/explore/",
      ),
      mastheadGap: (() => {
        const header = document.querySelector(".site-header").getBoundingClientRect();
        const banner = document.querySelector(".profile-masthead-banner").getBoundingClientRect();
        return banner.top - header.bottom;
      })(),
    };
  });
  const gutter = width < 768 ? 16 : 24;
  const expectedWidth = Math.min(960, geometry.viewportWidth - gutter * 2);
  const expectedX = (geometry.viewportWidth - expectedWidth) / 2;
  const edges = [
    ["wrapper", geometry.wrapper],
    ["masthead", geometry.masthead],
    ["banner", geometry.banner],
    ["video", geometry.video],
    ["profile", geometry.identity],
    ["filters", geometry.filters],
    ["first card", geometry.card],
  ];
  const context = `${route} viewport=${width}px geometry=${JSON.stringify(geometry)}`;
  assert(geometry.wrapper, `Feed wrapper is missing: ${context}`);
  assert(geometry.card, `Feed has no measurable card: ${context}`);
  for (const [label, rect] of edges) {
    assert(rect, `${label} is missing: ${context}`);
    assert(
      Math.abs(rect.x - expectedX) <= 1 &&
        Math.abs(rect.width - expectedWidth) <= 1,
      `${label} is not aligned to the centered ${expectedWidth}px feed column: ${context}`,
    );
  }
  assert(
    geometry.pageWidth <= geometry.viewportWidth + 2,
    `Feed page overflows horizontally: ${context}`,
  );
  assert(geometry.cardContent, `Feed card content edge is missing: ${context}`);
  assert(
    Math.abs(geometry.cardContent.actionsLeft - geometry.cardContent.left) <= 1,
    `Feed card actions do not align with its content edge: ${context} cardContent=${JSON.stringify(geometry.cardContent)}`,
  );
  if (geometry.previewImage) {
    assert(
      Math.abs(geometry.previewImage.left - geometry.previewImage.contentLeft) <= 1 &&
        geometry.previewImage.right <= geometry.cardContent.right + 1 &&
        geometry.previewImage.maxWidth === "100%",
      `Embedded preview does not align or fit its card content: ${context} preview=${JSON.stringify(geometry.previewImage)}`,
    );
  }
  assert(
    geometry.videoCount === 1 &&
      geometry.videoSource === "/assets/images/redesign/hero-loop-galaxy.mp4" &&
      geometry.videoPoster === "/assets/images/redesign/hero-galaxy-still.avif" &&
      geometry.videoFit === "cover" &&
      !geometry.hasOldBanner,
    `Feed route does not use the single galaxy video masthead: ${context}`,
  );
  assert(!geometry.hasExploreSidebar, `Feed route contains the duplicate Explore sidebar: ${context}`);
  assert(geometry.exploreLink, `Shared header has no Explore directory link: ${context}`);
  const expectedGap = width < 768 ? 16 : 24;
  assert(
    Math.abs(geometry.mastheadGap - expectedGap) <= 2,
    `Masthead-to-header gap is ${geometry.mastheadGap}px, expected ${expectedGap}px: ${context}`,
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fixtures = JSON.parse(await fs.readFile(args.fixtures, "utf8"));
  const out = path.resolve(args.out);
  await fs.mkdir(out, { recursive: true });
  const server = await serve(path.resolve(args.public));
  const results = [];

  const record = async (engine, check, task) => {
    try {
      await task();
      results.push({ engine, check, status: "PASS" });
    } catch (error) {
      results.push({
        engine,
        check,
        status: "FAIL",
        error: String(error).replaceAll(process.cwd(), "<workspace>"),
      });
    }
  };

  try {
    for (const [engine, browserType] of Object.entries(engines)) {
      let browser;
      try {
        browser = await browserType.launch({ headless: true });
      } catch (error) {
        results.push({ engine, check: "launch", status: "NOT RUN", error: String(error) });
        continue;
      }

      try {
        await record(engine, "desktop shell and Explore directory", async () => {
          const context = await contextFor(browser, server.origin);
          const page = await context.newPage();
          const pageErrors = [];
          page.on("pageerror", (error) => pageErrors.push(String(error)));
          await page.goto(`${server.origin}/`, { waitUntil: "load" });
          assert(await page.locator(".site-header").isVisible(), "Shared header is not visible");
          assert(await page.locator(".home-explore-sidebar").count() === 0, "Duplicate homepage Explore sidebar remains");
          assert(await page.locator('.site-header-nav a[href="/explore/"]').isVisible(), "Shared Explore navigation link is missing");
          assert(await page.locator(".desert-nav").count() === 0, "Legacy sidebar shell remains");
          assert(await page.locator(".mobile-toggle").count() === 0, "Legacy mobile shell remains");
          const homeGap = await page.evaluate(() => {
            const header = document.querySelector(".site-header").getBoundingClientRect();
            const banner = document.querySelector(".profile-masthead-banner").getBoundingClientRect();
            return { gap: banner.top - header.bottom, padding: getComputedStyle(document.body).paddingTop };
          });
          assert(Math.abs(homeGap.gap - 24) <= 2, `Desktop masthead gap is ${homeGap.gap}px, expected 24px`);
          assert(homeGap.padding === "0px", `Legacy body top padding remains: ${homeGap.padding}`);

          await page.locator('.site-header-nav a[href="/explore/"]').click();
          await page.waitForURL(`${server.origin}/explore/`);
          const hrefs = await page.locator(".explore-directory a[href]").evaluateAll((links) =>
            [...new Set(links.map((link) => {
              const href = link.getAttribute("href");
              return href === "/" || href.endsWith("/") ? href : `${href}/`;
            }))].sort(),
          );
          for (const required of [
            "/posts/",
            "/notes/",
            "/responses/",
            "/bookmarks/",
            "/rsvp/",
            "/reviews/",
            "/media/",
            "/streams/",
            "/live/",
            "/resources/presentations/",
            "/resources/ai-memex/",
            "/resume/",
            "/archive/",
            "/text/",
          ]) {
            assert(hrefs.includes(required), `Explore is missing ${required}`);
          }
          for (const href of hrefs) {
            if (!href?.startsWith("/") || href.startsWith("//")) continue;
            const response = await context.request.get(`${server.origin}${href}`);
            assert(response.ok(), `Explore destination failed: ${href}`);
          }
          await page.screenshot({ path: path.join(out, `${engine}-desktop-explore.png`) });
          assert(pageErrors.length === 0, `Page errors: ${pageErrors.join("; ")}`);
          await context.close();
        });

        await record(engine, "shared feed column and masthead across routes", async () => {
          const routes = [
            "/",
            "/featured/",
            "/timeline/posts/page/1/",
            "/timeline/posts/page/2/",
            "/timeline/all/page/2/",
            "/timeline/album-collection/page/1/",
          ];
          const context = await contextFor(browser, server.origin);
          const page = await context.newPage();
          try {
            for (const width of [390, 1440]) {
              await page.setViewportSize({ width, height: 900 });
              for (const route of routes) {
                await page.goto(`${server.origin}${route}`, { waitUntil: "load" });
                await page.evaluate(async () => {
                  await document.fonts.ready;
                  await new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                  );
                });
                await assertSharedFeedColumn(page, route, width);
                if (engine === "chromium") {
                  await page.screenshot({
                    path: path.join(
                      out,
                      `feed-column-${width}-${route === "/" ? "all" : route.split("/").filter(Boolean).join("-")}.png`,
                    ),
                  });
                }
              }
            }
            await page.setViewportSize({ width: 1440, height: 900 });
            for (const width of [320, 767, 768, 769, 1024, 1151, 1152, 1920]) {
              await page.setViewportSize({ width, height: 900 });
              await page.goto(`${server.origin}/`, { waitUntil: "load" });
              await assertSharedFeedColumn(page, "/", width);
            }
          } finally {
            await context.close();
          }
        });

        await record(engine, "feed filters preserve the masthead through navigation", async () => {
          const context = await contextFor(browser, server.origin, {
            viewport: { width: 390, height: 900 },
          });
          const page = await context.newPage();
          try {
            await page.goto(`${server.origin}/`, { waitUntil: "load" });
            const homeUrl = page.url();
            await page.locator('.filter-btn[data-filter="featured"]').click();
            await page.waitForFunction(
              () => document.querySelector(".unified-timeline")?.dataset.filter === "featured",
            );
            await assertSharedFeedColumn(page, "/dynamic/featured/", 390);
            await page.locator('.filter-btn[data-filter="posts"]').click();
            await page.waitForFunction(
              () => document.querySelector(".unified-timeline")?.dataset.filter === "posts",
            );
            await assertSharedFeedColumn(page, "/dynamic/posts/", 390);
            for (const filter of ["notes", "media", "all"]) {
              await page.locator(`.filter-btn[data-filter="${filter}"]`).click();
              await page.waitForFunction(
                (value) => document.querySelector(".unified-timeline")?.dataset.filter === value,
                filter,
              );
              const cardSelector = filter === "all"
                ? "#timelineItems .browse-card"
                : `#timelineItems .browse-card[data-filter-key="${filter}"]`;
              await page.locator(cardSelector).first().waitFor();
              await assertSharedFeedColumn(page, `/dynamic/${filter}/`, 390);
            }
            if (page.url() !== homeUrl) {
              throw new Error(`Filter selection changed the address from ${homeUrl} to ${page.url()}`);
            }
            await page.goBack();
            await page.waitForFunction(
              () => document.querySelector(".unified-timeline")?.dataset.filter === "media",
            );
            await page.goForward();
            await page.waitForFunction(
              () => document.querySelector(".unified-timeline")?.dataset.filter === "all",
            );
          } finally {
            await context.close();
          }
        });

        await record(engine, "reduced-motion masthead remains available on every feed", async () => {
          const context = await contextFor(browser, server.origin, {
            reducedMotion: "reduce",
          });
          const page = await context.newPage();
          try {
            for (const route of [
              "/",
              "/featured/",
              "/timeline/posts/page/2/",
              "/timeline/all/page/2/",
              "/timeline/album-collection/page/1/",
            ]) {
              await page.goto(`${server.origin}${route}`, { waitUntil: "load" });
              await page.waitForFunction(() => {
                const video = document.querySelector(".profile-masthead-video");
                return video?.dataset.autoplayState === "reduced-motion";
              });
              const video = await page.locator(".profile-masthead-video").evaluate((node) => ({
                paused: node.paused,
                controls: node.controls,
                poster: node.poster,
                source: node.querySelector("source")?.src,
              }));
              assert(video.paused && video.controls, `Reduced-motion masthead is not still usable: ${route}`);
              assert(
                video.poster.endsWith("/assets/images/redesign/hero-galaxy-still.avif") &&
                  video.source.endsWith("/assets/images/redesign/hero-loop-galaxy.mp4"),
                `Reduced-motion masthead lost its visual fallback or video source: ${route}`,
              );
            }
          } finally {
            await context.close();
          }
        });

        for (const viewport of [
          { label: "mobile", width: 390, height: 844 },
          { label: "desktop", width: 1440, height: 900 },
        ]) {
          for (const lighting of ["day", "night"]) {
            await record(engine, `browse card badge layout ${viewport.label} ${lighting}`, async () => {
              const context = await contextFor(browser, server.origin, {
                colorScheme: lighting === "night" ? "dark" : "light",
                viewport: { width: viewport.width, height: viewport.height },
              });
              const page = await context.newPage();
              await page.addInitScript((value) => localStorage.setItem("lighting", value), lighting);
              try {
                for (const route of [
                  "/",
                  "/featured/",
                  "/timeline/posts/page/1/",
                  "/timeline/media/page/1/",
                ]) {
                  await page.goto(`${server.origin}${route}`, { waitUntil: "load" });
                  await page.evaluate(async () => {
                    await document.fonts.ready;
                    await new Promise((resolve) =>
                      requestAnimationFrame(() => requestAnimationFrame(resolve)),
                    );
                  });
                  await assertBrowseCardLayout(page, route, route !== "/");
                  await page.locator(".browse-card").first().screenshot({
                    path: path.join(
                      out,
                      `${engine}-${viewport.label}-${lighting}-${route === "/" ? "all" : route.split("/").filter(Boolean).join("-")}-card.png`,
                    ),
                  });
                }
              } finally {
                await context.close();
              }
            });
          }
        }

        await record(engine, "UFO cursor asset and Field native fallback", async () => {
          const context = await contextFor(browser, server.origin, {
            reducedMotion: "no-preference",
          });
          const page = await context.newPage();
          const route = `${server.origin}${fixtures.routes.note}`;
          try {
            await page.goto(route, { waitUntil: "load" });
            const standard = await page.evaluate(() => ({
              bodyCursor: getComputedStyle(document.body).cursor,
              linkCursor: getComputedStyle(document.querySelector(".site-brand")).cursor,
              inputCursor: getComputedStyle(document.querySelector('input[type="url"]')).cursor,
              initialized: window.ufoCursor?.isInitialized,
            }));
            assert(standard.bodyCursor.includes("data:image/svg+xml"), "Standard body does not use the UFO cursor artwork");
            assert(standard.linkCursor.includes("data:image/svg+xml"), "Standard links do not use the interactive UFO artwork");
            assert(standard.inputCursor.includes("data:image/svg+xml") && standard.inputCursor.endsWith("text"), "URL fields do not use the alien text cursor");
            assert(standard.initialized, "Directional UFO cursor did not initialize for a fine pointer");

            await page.locator(".appearance-summary").click();
            await page.locator('[data-appearance-presentation="field"]').click();
            const field = await page.evaluate(() => ({
              bodyCursor: getComputedStyle(document.body).cursor,
              linkCursor: getComputedStyle(document.querySelector(".site-brand")).cursor,
            }));
            assert(field.bodyCursor === "auto" && field.linkCursor === "auto", "Field presentation did not restore native cursors");
          } finally {
            await context.close();
          }

          const reducedContext = await contextFor(browser, server.origin, {
            reducedMotion: "reduce",
          });
          const reducedPage = await reducedContext.newPage();
          try {
            await reducedPage.goto(route, { waitUntil: "load" });
            await reducedPage.mouse.move(40, 100);
            await reducedPage.mouse.move(320, 100);
            await reducedPage.waitForTimeout(100);
            const reduced = await reducedPage.evaluate(() => ({
              bodyCursor: getComputedStyle(document.body).cursor,
              initialized: window.ufoCursor?.isInitialized,
              tilted: document.body.classList.contains("ufo-tilt-right"),
            }));
            assert(reduced.bodyCursor.includes("data:image/svg+xml"), "Reduced motion removed the static UFO cursor");
            assert(!reduced.initialized && !reduced.tilted, "Reduced motion enabled dynamic cursor tilt");
          } finally {
            await reducedContext.close();
          }
        });

        await record(engine, "full-post tags render as links, not pills", async () => {
          const route = `${server.origin}${fixtures.routes.article}`;
          for (const lighting of ["day", "night"]) {
            const context = await contextFor(browser, server.origin, {
              colorScheme: lighting === "night" ? "dark" : "light",
            });
            const page = await context.newPage();
            await page.addInitScript((value) => localStorage.setItem("lighting", value), lighting);
            await page.goto(route, { waitUntil: "load" });
            const tags = page.locator(".post-tags-section .tag-link");
            assert(await tags.count() > 0, `${lighting} full post has no tags`);
            const style = await tags.first().evaluate((node) => {
              const value = getComputedStyle(node);
              return {
                background: value.backgroundColor,
                padding: value.padding,
                radius: value.borderRadius,
                fontSize: value.fontSize,
                sectionFontSize: getComputedStyle(node.closest(".post-tags-section")).fontSize,
              };
            });
            assert(
              style.background === "rgba(0, 0, 0, 0)" &&
                style.padding === "0px" &&
                style.radius === "0px" &&
                style.fontSize === style.sectionFontSize,
              `${lighting} full-post tag still has pill styling: ${JSON.stringify(style)}`,
            );
            await tags.first().hover();
            const hover = await tags.first().evaluate((node) => {
              const value = getComputedStyle(node);
              return { background: value.backgroundColor, transform: value.transform };
            });
            assert(
              hover.background === "rgba(0, 0, 0, 0)" && hover.transform === "none",
              `${lighting} full-post tag hover still looks like a button: ${JSON.stringify(hover)}`,
            );
            await context.close();
          }
        });

        await record(engine, "dynamic browse badge alignment", async () => {
          const context = await contextFor(browser, server.origin, {
            viewport: { width: 390, height: 844 },
          });
          const page = await context.newPage();
          try {
            await page.goto(`${server.origin}/`, { waitUntil: "load" });
            for (const filterType of ["notes", "media"]) {
              await page.locator(`.filter-btn[data-filter="${filterType}"]`).click();
              const dynamicCard = page.locator(
                `#timelineItems .browse-card[data-filter-key="${filterType}"]`,
              ).first();
              await dynamicCard.waitFor();
              await assertBrowseCardLayout(
                page,
                `/dynamic/${filterType}/`,
                true,
                dynamicCard,
              );
            }
          } finally {
            await context.close();
          }
        });

        if (engine === "chromium") {
          await record(engine, "homepage video autoplay respects reduced motion", async () => {
            const reducedContext = await contextFor(browser, server.origin, {
              reducedMotion: "reduce",
            });
            const reducedPage = await reducedContext.newPage();
            await reducedPage.goto(`${server.origin}/`, { waitUntil: "load" });
            await reducedPage.waitForFunction(() => {
              const video = document.querySelector("video[data-masthead-autoplay]");
              return video?.dataset.autoplayState === "reduced-motion";
            });
            const reducedState = await reducedPage.locator("video.profile-masthead-video").evaluate((video) => ({
              paused: video.paused,
              controls: video.controls,
              muted: video.muted,
              loop: video.loop,
              playsInline: video.playsInline,
              poster: video.poster,
            }));
            assert(reducedState.paused, "Reduced-motion preference did not pause the hero video");
            assert(reducedState.controls, "Hero video has no native pause controls");
            assert(reducedState.muted && reducedState.loop && reducedState.playsInline, "Hero video playback settings are incomplete");
            assert(
              reducedState.poster.endsWith("/assets/images/redesign/hero-galaxy-still.avif"),
              "Reduced-motion fallback is not the selected AVIF poster",
            );
            await reducedContext.close();

            const motionContext = await contextFor(browser, server.origin, {
              reducedMotion: "no-preference",
            });
            const motionPage = await motionContext.newPage();
            await motionPage.goto(`${server.origin}/`, { waitUntil: "load" });
            await motionPage.waitForFunction(() => {
              const video = document.querySelector("video[data-masthead-autoplay]");
              return video?.dataset.autoplayState === "playing" ||
                video?.dataset.autoplayState === "blocked" ||
                video?.dataset.autoplayState === "error";
            });
            const motionState = await motionPage.locator("video.profile-masthead-video").evaluate((video) => ({
              paused: video.paused,
              autoplayState: video.dataset.autoplayState,
            }));
            assert(
              motionState.autoplayState === "playing" && !motionState.paused,
              `Muted autoplay did not start: ${motionState.autoplayState}`,
            );
            await motionPage.emulateMedia({ reducedMotion: "reduce" });
            await motionPage.waitForFunction(() => {
              const video = document.querySelector("video[data-masthead-autoplay]");
              return video?.dataset.autoplayState === "reduced-motion" &&
                video.paused &&
                video.currentTime === 0;
            });
            await motionContext.close();
          });
        }

        await record(engine, "mobile visibility and no horizontal overflow", async () => {
          const context = await contextFor(browser, server.origin, {
            viewport: { width: 320, height: 800 },
          });
          const page = await context.newPage();
          await page.goto(`${server.origin}/`, { waitUntil: "load" });
          assert(
            (await page.locator(".home-explore-sidebar").count()) === 0,
            "Homepage must not duplicate Explore in a sidebar",
          );
          assert(await page.locator('.site-header-nav a[href="/explore/"]').isVisible(), "Mobile header Explore link is hidden");
          assert(await page.locator(".site-header-nav").isVisible(), "Mobile header navigation is hidden");
          const bodyTopPadding = await page.locator("body").evaluate((node) => getComputedStyle(node).paddingTop);
          assert(bodyTopPadding === "0px", `Legacy body top padding remains: ${bodyTopPadding}`);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2);
          assert(!overflow, "Mobile page overflows horizontally");
          const layout = await page.evaluate(() => {
            const rect = (selector) => {
              const { x, y, width, height, bottom } = document.querySelector(selector).getBoundingClientRect();
              return { x, y, width, height, bottom, centerY: y + height / 2 };
            };
            return {
              brand: rect(".site-brand"),
              appearance: rect(".appearance-control"),
              nav: rect(".site-header-nav"),
              summary: rect(".appearance-summary"),
              links: [...document.querySelectorAll(".site-header-nav > a")].map((node) => {
                const { x, width } = node.getBoundingClientRect();
                return { x, width };
              }),
            };
          });
          assert(layout.nav.y >= layout.brand.bottom - 1, "Mobile navigation is not below the brand");
          assert(layout.appearance.y >= layout.nav.y && layout.appearance.bottom <= layout.nav.bottom, "Appearance is not inside the mobile navigation row");
          assert(Math.abs(layout.appearance.centerY - layout.summary.centerY) <= 2, "Appearance summary is not centered in its control");
          assert(layout.links.length === 3 && Math.max(...layout.links.map((link) => link.width)) - Math.min(...layout.links.map((link) => link.width)) <= 1, "Explore, Search, and Subscribe columns are not equal");
          const mobileGap = await page.evaluate(() => {
            const header = document.querySelector(".site-header").getBoundingClientRect();
            const banner = document.querySelector(".profile-masthead-banner").getBoundingClientRect();
            return banner.top - header.bottom;
          });
          assert(Math.abs(mobileGap - 16) <= 2, `Mobile masthead gap is ${mobileGap}px, expected 16px`);
          await page.locator(".appearance-summary").click();
          const panel = await page.locator(".appearance-panel").boundingBox();
          assert(panel && panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= 320 && panel.y + panel.height <= 800, "Appearance panel escapes the mobile viewport");
          await page.screenshot({ path: path.join(out, `${engine}-mobile-home.png`) });
          await context.close();
        });

        await record(engine, "brand mark contrast in day and night", async () => {
          for (const lighting of ["day", "night"]) {
            const context = await contextFor(browser, server.origin, {
              colorScheme: lighting === "night" ? "dark" : "light",
              viewport: { width: 390, height: 844 },
            });
            const page = await context.newPage();
            await page.addInitScript((value) => localStorage.setItem("lighting", value), lighting);
            await page.goto(`${server.origin}/`, { waitUntil: "load" });
            await assertLogoContrast(page, `${engine} ${lighting}`);
            await context.close();
          }
        });

        await record(engine, "no-JS navigation and Appearance fallback", async () => {
          const context = await contextFor(browser, server.origin, {
            javaScriptEnabled: false,
            viewport: { width: 390, height: 844 },
          });
          const page = await context.newPage();
          await page.goto(`${server.origin}/`, { waitUntil: "load" });
          await page.locator(".appearance-summary").click();
          assert(await page.locator(".appearance-panel").isVisible(), "Native Appearance disclosure did not open");
          assert(
            await page.locator(".appearance-choice:disabled").count() === 5,
            "No-JS Appearance controls are not safely disabled",
          );
          assert(await page.locator(".appearance-noscript").isVisible(), "No-JS fallback message is missing");
          await page.locator('.site-header-nav a[href="/explore/"]').click();
          await page.waitForURL(`${server.origin}/explore/`);
          assert((await page.locator("body").innerText()).includes("Explore"), "No-JS Explore navigation failed");
          await context.close();
        });

        await record(engine, "keyboard Appearance controls", async () => {
          const context = await contextFor(browser, server.origin);
          const page = await context.newPage();
          await page.goto(`${server.origin}/`, { waitUntil: "load" });
          const summary = page.locator(".appearance-summary");
          await summary.focus();
          await summary.press("Enter");
          assert(await page.locator(".appearance-control").evaluate((node) => node.hasAttribute("open")), "Enter did not open Appearance");
          const field = page.locator('[data-appearance-presentation="field"]');
          await field.focus();
          await field.press("Enter");
          assert(await page.locator("html").getAttribute("data-presentation") === "field", "Keyboard Field selection failed");
          await page.keyboard.press("Escape");
          assert(!(await page.locator(".appearance-control").evaluate((node) => node.hasAttribute("open"))), "Escape did not close Appearance");
          assert(await summary.evaluate((node) => node === document.activeElement), "Focus did not return to Appearance");
          await context.close();
        });

        await record(engine, "legacy theme migration and system preference", async () => {
          const context = await contextFor(browser, server.origin, { colorScheme: "dark" });
          const page = await context.newPage();
          await page.addInitScript(() => {
            localStorage.setItem("theme", "dark");
          });
          await page.goto(`${server.origin}/`, { waitUntil: "load" });
          assert(await page.locator("html").getAttribute("data-lighting") === "night", "Legacy dark theme did not migrate to night");
          assert(await page.locator("html").getAttribute("data-theme") === "night", "Migrated night theme was not applied");
          assert(await page.locator("body").getAttribute("data-theme") === "dark", "Legacy shell styles did not receive dark compatibility mode");
          assert(await page.evaluate(() => localStorage.getItem("lighting")) === "night", "Migrated lighting was not stored");
          assert(await page.evaluate(() => localStorage.getItem("theme")) === null, "Legacy theme key was not removed");
          await context.close();

          const systemContext = await contextFor(browser, server.origin, { colorScheme: "dark" });
          const systemPage = await systemContext.newPage();
          await systemPage.goto(`${server.origin}/`, { waitUntil: "load" });
          assert(await systemPage.locator("html").getAttribute("data-lighting") === "system", "Missing storage must use system lighting");
          assert(await systemPage.locator("html").getAttribute("data-theme") === "night", "Dark system preference was ignored");
          await systemPage.emulateMedia({ colorScheme: "light" });
          await systemPage.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "day");
          await systemContext.close();
        });

        await record(engine, "button and outline contrast in every lighting mode", async () => {
          const context = await contextFor(browser, server.origin, {
            colorScheme: "light",
            reducedMotion: "reduce",
          });
          const page = await context.newPage();
          await page.goto(`${server.origin}/`, { waitUntil: "load" });
          await page.locator(".appearance-summary").click();
          await page.evaluate(() => {
            const primary = document.createElement("button");
            primary.className = "btn btn-primary";
            primary.textContent = "Primary contrast probe";
            primary.dataset.contrastProbe = "primary";
            const secondary = document.createElement("button");
            secondary.className = "btn btn-secondary";
            secondary.textContent = "Outline contrast probe";
            secondary.dataset.contrastProbe = "outline";
            document.body.append(primary, secondary);
          });

          const verifyContrast = async (expectedTheme, expectedMode, label) => {
            await page.evaluate(() =>
              document.querySelector('[data-contrast-probe="outline"]').focus({ preventScroll: true }),
            );
            await page.mouse.move(1, 1);
            await page.waitForFunction(() => {
              const button = document.querySelector('[data-contrast-probe="outline"]');
              if (!button) return false;
              const style = getComputedStyle(button);
              const focus = getComputedStyle(document.documentElement).getPropertyValue("--focus").trim();
              const probe = document.createElement("span");
              probe.style.color = focus;
              document.body.append(probe);
              const expected = getComputedStyle(probe).color;
              probe.remove();
              return style.outlineStyle === "solid" && style.outlineColor === expected;
            });
            const styles = await page.evaluate(() => {
              const root = document.documentElement;
              const primary = document.querySelector('[data-contrast-probe="primary"]');
              const outline = document.querySelector('[data-contrast-probe="outline"]');
              const primaryStyle = getComputedStyle(primary);
              const outlineStyle = getComputedStyle(outline);
              const rootStyle = getComputedStyle(root);
              return {
                theme: root.getAttribute("data-theme"),
                mode: root.getAttribute("data-mode"),
                lighting: root.getAttribute("data-lighting"),
                buttonTextToken: primaryStyle.getPropertyValue("--button-text").trim(),
                onAccentToken: primaryStyle.getPropertyValue("--on-accent").trim(),
                buttonBackgroundToken: primaryStyle.getPropertyValue("--button-background").trim(),
                rootButtonTextToken: rootStyle.getPropertyValue("--button-text").trim(),
                primaryText: primaryStyle.color,
                primaryBackground: primaryStyle.backgroundColor,
                pageBackground: getComputedStyle(document.body).backgroundColor,
                outlineText: outlineStyle.color,
                outlineBorder: outlineStyle.borderTopColor,
                focusOutline: outlineStyle.outlineColor,
                focusOutlineStyle: outlineStyle.outlineStyle,
              };
            });
            assert(styles.theme === expectedTheme, `${label}: expected ${expectedTheme}, got ${styles.theme}`);
            assert(styles.mode === expectedMode, `${label}: expected ${expectedMode} mode, got ${styles.mode}`);
            assert(styles.buttonTextToken && !styles.buttonTextToken.includes("var("), `${label}: --button-text did not resolve`);
            assert(
              sameColor(styles.buttonTextToken, styles.primaryText),
              `${label}: primary button text does not use resolved --button-text (${styles.primaryText} vs ${styles.buttonTextToken})`,
            );
            assert(
              sameColor(styles.buttonTextToken, styles.onAccentToken),
              `${label}: --button-text does not use --on-accent (${styles.buttonTextToken} vs ${styles.onAccentToken}; root ${styles.rootButtonTextToken})`,
            );
            assert(
              sameColor(styles.buttonBackgroundToken, styles.primaryBackground),
              `${label}: primary button background does not use its resolved theme token (${styles.primaryBackground} vs ${styles.buttonBackgroundToken})`,
            );
            assert(
              contrastRatio(styles.primaryText, styles.primaryBackground) >= 4.5,
              `${label}: primary button text contrast is below 4.5:1 (${styles.primaryText} on ${styles.primaryBackground})`,
            );
            assert(
              contrastRatio(styles.outlineText, styles.pageBackground) >= 4.5,
              `${label}: outlined button text contrast is below 4.5:1`,
            );
            assert(
              contrastRatio(styles.outlineBorder, styles.pageBackground) >= 3,
              `${label}: outlined button border contrast is below 3:1`,
            );
            assert(
              styles.focusOutlineStyle === "solid"
                && contrastRatio(styles.focusOutline, styles.pageBackground) >= 3,
              `${label}: focus outline contrast is below 3:1 (${styles.focusOutline} on ${styles.pageBackground})`,
            );
          };

          await verifyContrast("day", "standard", "system light");
          await page.locator('[data-appearance-lighting="day"]').click();
          await verifyContrast("day", "standard", "explicit day");
          await page.locator('[data-appearance-presentation="field"]').click();
          await verifyContrast("day", "field", "day field");
          await page.locator('[data-appearance-lighting="night"]').click();
          await verifyContrast("night", "field", "night field");
          await page.locator('[data-appearance-presentation="standard"]').click();
          await verifyContrast("night", "standard", "explicit night");
          await page.locator('[data-appearance-lighting="system"]').click();
          await verifyContrast("day", "standard", "system light restored");
          await page.emulateMedia({ colorScheme: "dark" });
          await page.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "night");
          await verifyContrast("night", "standard", "system dark");

          const designPage = await context.newPage();
          await designPage.emulateMedia({ colorScheme: "dark" });
          await designPage.goto(`${server.origin}/design/`, { waitUntil: "load" });
          await designPage.locator(".appearance-summary").click();
          const verifyDesignLinkCue = async (label, expectedTheme, expectedMode) => {
            const link = designPage.locator(".design-page-footer p a").first();
            const style = await link.evaluate((node) => {
              const computed = getComputedStyle(node);
              return {
                theme: document.documentElement.getAttribute("data-theme"),
                mode: document.documentElement.getAttribute("data-mode"),
                decoration: computed.textDecorationLine,
                offset: computed.textUnderlineOffset,
              };
            });
            assert(style.theme === expectedTheme, `${label}: expected ${expectedTheme}, got ${style.theme}`);
            assert(style.mode === expectedMode, `${label}: expected ${expectedMode}, got ${style.mode}`);
            assert(style.decoration.includes("underline"), `${label}: design-page text link has no persistent underline`);
            assert(style.offset !== "auto", `${label}: design-page underline has no offset`);
          };
          await verifyDesignLinkCue("system dark link", "night", "standard");
          await designPage.emulateMedia({ colorScheme: "light" });
          await designPage.waitForFunction(() => document.documentElement.getAttribute("data-theme") === "day");
          await verifyDesignLinkCue("system light link", "day", "standard");
          await designPage.locator('[data-appearance-lighting="day"]').click();
          await verifyDesignLinkCue("explicit day link", "day", "standard");
          await designPage.locator('[data-appearance-presentation="field"]').click();
          await verifyDesignLinkCue("day field link", "day", "field");
          await designPage.locator('[data-appearance-lighting="night"]').click();
          await verifyDesignLinkCue("night field link", "night", "field");
          await designPage.locator('[data-appearance-presentation="standard"]').click();
          await verifyDesignLinkCue("explicit night link", "night", "standard");
          await context.close();
        });

        await record(engine, "travel-button-contrast across four palettes", async () => {
          const travelContext = await contextFor(browser, server.origin, {
            colorScheme: "light",
            reducedMotion: "reduce",
          });
          const travelPage = await travelContext.newPage();
          await travelPage.goto(`${server.origin}${fixtures.routes["travel-guide"]}`, { waitUntil: "load" });
          await travelPage.locator(".appearance-summary").click();

          const links = travelPage.locator(".travel-place-card .coordinate-links a.btn:visible");
          assert(await links.count() >= 2, "Travel coordinate links are missing");
          await travelPage.locator(".travel-place-card").first().evaluate((card) => {
            const button = document.createElement("button");
            button.className = "btn btn-primary";
            button.textContent = "Disabled contrast probe";
            button.disabled = true;
            button.dataset.disabledContrastProbe = "true";
            button.dataset.clickCount = "0";
            button.addEventListener("click", () => {
              button.dataset.clickCount = String(Number(button.dataset.clickCount) + 1);
            });
            card.append(button);
          });

          const verifyPalette = async (expectedTheme, expectedMode, label) => {
            await travelPage.mouse.move(1, 1);
            await travelPage.waitForTimeout(50);
            const normal = await travelPage.evaluate(() => {
              const root = document.documentElement;
              const links = [...document.querySelectorAll(".travel-place-card .coordinate-links a.btn")]
                .filter((link) => link.getClientRects().length > 0);
              const card = links[0]?.closest(".travel-place-card");
              return {
                theme: root.getAttribute("data-theme"),
                mode: root.getAttribute("data-mode"),
                cardBackground: card ? getComputedStyle(card).backgroundColor : "",
                links: links.map((link) => {
                  const style = getComputedStyle(link);
                  return { color: style.color, border: style.borderTopColor };
                }),
              };
            });
            assert(normal.theme === expectedTheme, `${label}: expected ${expectedTheme}, got ${normal.theme}`);
            assert(normal.mode === expectedMode, `${label}: expected ${expectedMode} mode, got ${normal.mode}`);
            assert(normal.links.length >= 2, `${label}: travel coordinate links are not visible`);
            for (const link of normal.links) {
              assert(
                contrastRatio(link.color, normal.cardBackground) >= 4.5,
                `${label}: coordinate-link text contrast is below 4.5:1 (${link.color} on ${normal.cardBackground})`,
              );
              assert(
                contrastRatio(link.border, normal.cardBackground) >= 3,
                `${label}: coordinate-link border contrast is below 3:1 (${link.border} on ${normal.cardBackground})`,
              );
            }

            await links.first().hover();
            await travelPage.waitForTimeout(50);
            const hovered = await links.first().evaluate((link) => {
              const style = getComputedStyle(link);
              return {
                color: style.color,
                background: style.backgroundColor,
                border: style.borderTopColor,
                buttonText: style.getPropertyValue("--button-text").trim(),
                buttonBackground: style.getPropertyValue("--button-background").trim(),
                cardBackground: getComputedStyle(link.closest(".travel-place-card")).backgroundColor,
              };
            });
            assert(
              sameColor(hovered.color, hovered.buttonText),
              `${label}: hover text does not use --button-text (${hovered.color} vs ${hovered.buttonText})`,
            );
            assert(
              sameColor(hovered.background, hovered.buttonBackground)
                && sameColor(hovered.border, hovered.buttonBackground),
              `${label}: hover background and border do not use --button-background`,
            );
            assert(
              contrastRatio(hovered.color, hovered.background) >= 4.5,
              `${label}: hovered coordinate-link text contrast is below 4.5:1`,
            );
            assert(
              contrastRatio(hovered.border, hovered.cardBackground) >= 3,
              `${label}: hovered coordinate-link border contrast is below 3:1`,
            );

            await travelPage.mouse.move(1, 1);
            await travelPage.keyboard.press("Tab");
            await links.first().focus();
            await travelPage.waitForFunction(() => {
              const link = document.querySelector(".travel-place-card .coordinate-links a.btn:focus-visible");
              if (!link) return false;
              const style = getComputedStyle(link);
              const probe = document.createElement("span");
              probe.style.color = style.getPropertyValue("--button-text").trim();
              probe.style.backgroundColor = style.getPropertyValue("--button-background").trim();
              probe.style.borderTopColor = style.getPropertyValue("--button-background").trim();
              probe.style.outlineColor = getComputedStyle(document.documentElement)
                .getPropertyValue("--focus")
                .trim();
              document.body.append(probe);
              const expected = getComputedStyle(probe);
              const settled = style.color === expected.color
                && style.backgroundColor === expected.backgroundColor
                && style.borderTopColor === expected.borderTopColor
                && style.outlineColor === expected.outlineColor;
              probe.remove();
              return settled;
            });
            const focused = await travelPage.evaluate(() => {
              const link = document.querySelector(".travel-place-card .coordinate-links a.btn:focus-visible");
              if (!link) {
                const active = document.activeElement;
                return {
                  focusVisible: false,
                  activeTag: active?.tagName ?? "",
                  activeClass: active?.className ?? "",
                };
              }
              const style = getComputedStyle(link);
              return {
                focusVisible: true,
                color: style.color,
                background: style.backgroundColor,
                border: style.borderTopColor,
                outline: style.outlineColor,
                outlineStyle: style.outlineStyle,
                buttonText: style.getPropertyValue("--button-text").trim(),
                buttonBackground: style.getPropertyValue("--button-background").trim(),
                cardBackground: getComputedStyle(link.closest(".travel-place-card")).backgroundColor,
              };
            });
            assert(
              focused.focusVisible,
              `${label}: keyboard focus is not visibly styled (active ${focused.activeTag}.${focused.activeClass})`,
            );
            assert(
              sameColor(focused.color, focused.buttonText),
              `${label}: focus text does not use --button-text (${focused.color} vs ${focused.buttonText})`,
            );
            assert(
              sameColor(focused.background, focused.buttonBackground)
                && sameColor(focused.border, focused.buttonBackground),
              `${label}: focus background and border do not use --button-background`,
            );
            assert(
              contrastRatio(focused.color, focused.background) >= 4.5,
              `${label}: focused coordinate-link text contrast is below 4.5:1`,
            );
            assert(
              focused.outlineStyle === "solid"
                && contrastRatio(focused.outline, focused.cardBackground) >= 3,
              `${label}: keyboard focus indicator contrast is below 3:1 (${focused.outline} on ${focused.cardBackground}, ${focused.outlineStyle})`,
            );

            const disabled = await travelPage.locator("[data-disabled-contrast-probe]").evaluate((button) => {
              button.click();
              const style = getComputedStyle(button);
              return {
                disabled: button.disabled,
                color: style.color,
                background: style.backgroundColor,
                opacity: style.opacity,
                cursor: style.cursor,
                clicks: button.dataset.clickCount,
              };
            });
            assert(disabled.disabled, `${label}: disabled contrast probe is not natively disabled`);
            assert(disabled.opacity === "1", `${label}: disabled button text is faded (${disabled.opacity})`);
            assert(
              contrastRatio(disabled.color, disabled.background) >= 4.5,
              `${label}: disabled button label contrast is below 4.5:1`,
            );
            assert(disabled.cursor.includes("not-allowed"), `${label}: disabled cursor fallback is missing`);
            assert(disabled.clicks === "0", `${label}: disabled button was activated`);
          };

          await travelPage.locator('[data-appearance-lighting="day"]').click();
          await travelPage.locator('[data-appearance-presentation="standard"]').click();
          await travelPage.waitForTimeout(50);
          await verifyPalette("day", "standard", "day");
          await travelPage.locator('[data-appearance-lighting="night"]').click();
          await travelPage.waitForTimeout(50);
          await verifyPalette("night", "standard", "night");
          await travelPage.locator('[data-appearance-presentation="field"]').click();
          await travelPage.waitForTimeout(50);
          await verifyPalette("night", "field", "night field");
          await travelPage.locator('[data-appearance-lighting="day"]').click();
          await travelPage.waitForTimeout(50);
          await verifyPalette("day", "field", "day field");
          await travelContext.close();
        });

        await record(engine, "denied storage and Field mode", async () => {
          const context = await contextFor(browser, server.origin, {
            colorScheme: "dark",
            reducedMotion: "reduce",
          });
          const page = await context.newPage();
          const pageErrors = [];
          page.on("pageerror", (error) => pageErrors.push(String(error)));
          await page.addInitScript(() => {
            Object.defineProperty(window, "localStorage", {
              configurable: true,
              get() {
                throw new DOMException("Storage denied", "SecurityError");
              },
            });
          });
          await page.goto(`${server.origin}/`, { waitUntil: "load" });
          assert(await page.locator("html").getAttribute("data-theme") === "night", "Denied storage broke system lighting");
          await page.locator(".appearance-summary").click();
          await page.locator('[data-appearance-presentation="field"]').click();
          assert(await page.locator("html").getAttribute("data-presentation") === "field", "Field mode was not applied");
          assert(await page.locator("html").getAttribute("data-mode") === "field", "PR 01 Field token mode was not applied");
          const effects = await page.locator(".site-header").evaluate((node) => {
            const style = getComputedStyle(node);
            return { backdrop: style.backdropFilter, shadow: style.boxShadow };
          });
          assert(effects.backdrop === "none", "Field header kept backdrop effects");
          assert(effects.shadow === "none", "Field header kept shadow effects");
          assert(pageErrors.length === 0, `Denied storage produced page errors: ${pageErrors.join("; ")}`);
          await context.close();
        });

        await record(engine, "PR 00 route preservation", async () => {
          const context = await contextFor(browser, server.origin);
          for (const route of Object.values(fixtures.routes)) {
            if (typeof route !== "string") continue;
            const response = await context.request.get(`${server.origin}${route}`);
            assert(response.ok(), `PR 00 route failed: ${route}`);
          }
          await context.close();
        });
      } finally {
        await browser.close();
      }
    }
  } finally {
    await server.close();
  }

  const counts = Object.fromEntries(
    ["PASS", "FAIL", "NOT RUN"].map((status) => [
      status,
      results.filter((result) => result.status === status).length,
    ]),
  );
  const report = {
    status: counts.FAIL || counts["NOT RUN"] || !results.length ? "FAIL" : "PASS",
    counts,
    results,
  };
  await fs.writeFile(path.join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(report.status, counts);
  process.exitCode = report.status === "PASS" ? 0 : 1;
}

main().catch((error) => {
  console.error("ERROR", error);
  process.exitCode = 1;
});
