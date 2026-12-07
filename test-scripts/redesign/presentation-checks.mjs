#!/usr/bin/env node

import fs from "node:fs/promises";
import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";

const engines = { chromium, firefox, webkit };
const viewports = [
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [320, 800],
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
  ".xml": "application/xml",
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
    try {
      if ((await fs.stat(candidate)).isFile()) return candidate;
    } catch {
      // Continue to the directory index candidate.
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
    const content = await fs.readFile(file);
    response.writeHead(200, {
      "content-type": mimeTypes[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "content-length": content.length,
    });
    response.end(request.method === "HEAD" ? undefined : content);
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

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

async function waitForReveal(page) {
  await page.waitForFunction(
    () => typeof Reveal !== "undefined" && Reveal.isReady(),
    undefined,
    { timeout: 30_000 },
  );
}

async function presentationSnapshot(page) {
  return page.evaluate(() => {
    const config = Reveal.getConfig();
    const slides = Reveal.getSlides();
    const horizontals = Array.from(
      document.querySelectorAll(".reveal .slides > section"),
    );
    const configKeys = [
      "autoSlide",
      "autoSlideMethod",
      "autoSlideStoppable",
      "backgroundTransition",
      "center",
      "controls",
      "disableLayout",
      "embedded",
      "fragments",
      "hash",
      "height",
      "keyboard",
      "loop",
      "margin",
      "maxScale",
      "minScale",
      "mouseWheel",
      "overview",
      "pdfSeparateFragments",
      "progress",
      "rtl",
      "showNotes",
      "touch",
      "transition",
      "transitionSpeed",
      "width",
    ];
    const selectedConfig = Object.fromEntries(
      configKeys.map((key) => [key, config[key]]),
    );
    const slideOrder = slides.map((slide) => {
      const clone = slide.cloneNode(true);
      clone.querySelectorAll("aside.notes").forEach((node) => node.remove());
      const heading = clone.querySelector("h1,h2,h3")?.textContent.trim() ?? "";
      return {
        heading,
        content: clone.textContent.replace(/\s+/g, " ").trim(),
      };
    });
    const resourcesHeading = Array.from(document.querySelectorAll("h2,h3")).find(
      (heading) => heading.textContent.trim() === "Resources",
    );
    const resourceList = resourcesHeading?.nextElementSibling;
    return {
      totalSlides: Reveal.getTotalSlides(),
      horizontalSlides: horizontals.length,
      verticalByHorizontal: horizontals.map(
        (horizontal) => horizontal.querySelectorAll(":scope > section").length || 1,
      ),
      slideOrder,
      notes: document.querySelectorAll(".reveal aside.notes").length,
      fragments: document.querySelectorAll(".reveal .fragment").length,
      layoutClasses: Array.from(
        new Set(
          Array.from(document.querySelectorAll(".reveal [class]"))
            .flatMap((element) => Array.from(element.classList))
            .filter((name) => name.startsWith("layout-")),
        ),
      ).sort(),
      media: document.querySelectorAll(
        ".reveal img,.reveal svg,.reveal video,.reveal audio,.reveal iframe",
      ).length,
      transitions: document.querySelectorAll(
        ".reveal .slides section[data-transition]",
      ).length,
      backgrounds: document.querySelectorAll(
        ".reveal .slides section[data-background]",
      ).length,
      math: document.querySelectorAll(
        ".reveal .math,.reveal .katex,.reveal .MathJax",
      ).length,
      resourceLinks: Array.from(resourceList?.querySelectorAll("a[href]") ?? []).map(
        (link) => ({ href: link.getAttribute("href"), text: link.textContent.trim() }),
      ),
      themes: Array.from(
        document.querySelectorAll('link[rel="stylesheet"][href*="/revealjs/dist/theme/"]'),
      ).map((link) => link.getAttribute("href")),
      config: selectedConfig,
      plugins: Object.keys(Reveal.getPlugins?.() ?? {}).sort(),
      canonical: document
        .querySelector('link[rel="canonical"]')
        ?.getAttribute("href"),
      state: Reveal.getState(),
      hash: location.hash,
    };
  });
}

function compactPresentationSnapshot(snapshot) {
  return {
    ...snapshot,
    slideOrder: {
      count: snapshot.slideOrder.length,
      headings: snapshot.slideOrder.map((slide) => slide.heading),
      sha256: sha256(JSON.stringify(snapshot.slideOrder)),
    },
    state: {
      h: snapshot.state.indexh,
      v: snapshot.state.indexv,
      f: snapshot.state.indexf,
      paused: snapshot.state.paused,
      overview: snapshot.state.overview,
    },
  };
}

function assertSnapshotMatchesFixture(snapshot, fixture, behavior) {
  if (snapshot.horizontalSlides !== fixture.rendered_slide_count.horizontal) {
    throw new Error(
      `Horizontal slide count changed: ${snapshot.horizontalSlides} !== ${fixture.rendered_slide_count.horizontal}`,
    );
  }
  if (snapshot.totalSlides !== fixture.rendered_slide_count.total) {
    throw new Error(
      `Total slide count changed: ${snapshot.totalSlides} !== ${fixture.rendered_slide_count.total}`,
    );
  }
  if (
    JSON.stringify(snapshot.verticalByHorizontal) !==
    JSON.stringify(fixture.rendered_slide_count.vertical_by_horizontal)
  ) {
    throw new Error("Vertical slide groups changed");
  }
  const headings = snapshot.slideOrder.map((slide) => slide.heading);
  const expectedHeadings = fixture.slide_order.map((slide) => slide.title);
  if (JSON.stringify(headings) !== JSON.stringify(expectedHeadings)) {
    throw new Error(`Slide order/headings changed: ${JSON.stringify(headings)}`);
  }
  if (snapshot.notes !== fixture.source_features.notes) {
    throw new Error(`Speaker notes changed: ${snapshot.notes}`);
  }
  if (snapshot.fragments !== fixture.source_features.fragments) {
    throw new Error(`Fragments changed: ${snapshot.fragments}`);
  }
  if (snapshot.media !== fixture.source_features.media) {
    throw new Error(`Presentation media changed: ${snapshot.media}`);
  }
  if (snapshot.transitions !== fixture.source_features.transitions) {
    throw new Error(`Slide transitions changed: ${snapshot.transitions}`);
  }
  if (snapshot.backgrounds !== fixture.source_features.backgrounds) {
    throw new Error(`Slide backgrounds changed: ${snapshot.backgrounds}`);
  }
  if (snapshot.math !== fixture.source_features.math) {
    throw new Error(`Presentation math changed: ${snapshot.math}`);
  }
  if (
    JSON.stringify(snapshot.resourceLinks) !==
    JSON.stringify(fixture.resource_links)
  ) {
    throw new Error("Presentation resources changed");
  }
  if (
    JSON.stringify(snapshot.layoutClasses) !==
    JSON.stringify(fixture.source_features.layout_classes)
  ) {
    throw new Error("Presentation layout classes changed");
  }
  if (
    JSON.stringify(snapshot.themes) !==
    JSON.stringify(fixture.theme_stylesheets)
  ) {
    throw new Error("Presentation theme changed");
  }
  if (snapshot.canonical !== fixture.canonical) {
    throw new Error("Presentation canonical changed");
  }
  for (const [key, value] of Object.entries(fixture.initialization.values)) {
    if (snapshot.config[key] !== value) {
      throw new Error(`Reveal ${key} changed: ${snapshot.config[key]}`);
    }
  }
  const expectedPlugins = behavior.plugins;
  if (JSON.stringify(snapshot.plugins) !== JSON.stringify(expectedPlugins)) {
    throw new Error(`Reveal plugins changed: ${snapshot.plugins}`);
  }
  if (JSON.stringify(snapshot.config) !== JSON.stringify(behavior.config)) {
    throw new Error("Reveal configuration changed");
  }
}

async function checkRevealInteractions(
  page,
  expectedRoute,
  out,
  label,
  expectedSlides,
) {
  await page.goto(expectedRoute, { waitUntil: "load", timeout: 30_000 });
  await waitForReveal(page);
  await page.evaluate(() => Reveal.slide(0, 0, 0));

  const initial = await page.evaluate(() => Reveal.getState());
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(250);
  const keyboard = await page.evaluate(() => ({
    state: Reveal.getState(),
    hash: location.hash,
    config: Reveal.getConfig(),
  }));
  if (keyboard.state.indexh <= initial.indexh) {
    throw new Error("Reveal keyboard navigation did not advance");
  }
  if (!keyboard.config.hash && keyboard.hash) {
    throw new Error("Reveal hash was enabled unexpectedly");
  }

  await page.evaluate(() => {
    Reveal.slide(0, 0, 0);
    const slide = Reveal.getCurrentSlide();
    const fragment = document.createElement("span");
    fragment.id = "presentation-contract-fragment";
    fragment.className = "fragment";
    fragment.textContent = "fragment";
    slide.append(fragment);
    Reveal.sync();
  });
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(100);
  const fragment = await page.evaluate(() =>
    Reveal.getCurrentSlide()
      .querySelector("#presentation-contract-fragment")
      ?.classList.contains("current-fragment"),
  );
  if (!fragment) throw new Error("Reveal fragment navigation did not advance");

  await page.evaluate(() => {
    document.querySelector("#presentation-contract-fragment")?.remove();
    Reveal.sync();
    Reveal.toggleOverview(true);
  });
  if (!(await page.evaluate(() => Reveal.isOverview()))) {
    throw new Error("Reveal overview did not open");
  }
  await page.screenshot({
    path: path.join(out, `${label}-overview.png`),
    fullPage: false,
  });
  await page.evaluate(() => Reveal.toggleOverview(false));

  let fullscreen = { supported: false, entered: false };
  if (await page.evaluate(() => document.fullscreenEnabled)) {
    await page.keyboard.press("f");
    await page.waitForTimeout(150);
    fullscreen = await page.evaluate(() => ({
      supported: true,
      entered: Boolean(document.fullscreenElement),
    }));
    if (!fullscreen.entered) throw new Error("Reveal fullscreen did not open");
    await page.keyboard.press("f");
    await page.waitForTimeout(150);
  }

  const returnRoute = new URL(expectedRoute);
  returnRoute.searchParams.set("print-pdf", "");
  await page.goto(returnRoute.href, { waitUntil: "load", timeout: 30_000 });
  await waitForReveal(page);
  await page.waitForFunction(
    (total) => Reveal.getTotalSlides() === total,
    expectedSlides,
    { timeout: 30_000 },
  );
  const print = await page.evaluate(() => ({
    active: Reveal.isPrintingPDF(),
    totalSlides: Reveal.getTotalSlides(),
  }));
  if (!print.active) throw new Error("Reveal print mode did not activate");
  return { keyboard, fullscreen, print };
}

async function checkRevealTouch(browser, origin, route, routeBlock) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    serviceWorkers: "block",
    colorScheme: "dark",
  });
  await context.route("**/*", routeBlock);
  const page = await context.newPage();
  await page.goto(`${origin}${route}`, {
    waitUntil: "load",
    timeout: 30_000,
  });
  await waitForReveal(page);
  await page.evaluate(() => Reveal.slide(0, 0, 0));
  const next = page.locator(".reveal .navigate-right.enabled").first();
  if ((await next.count()) !== 1) throw new Error("Reveal touch navigation unavailable");
  await next.tap();
  await page.waitForTimeout(200);
  const state = await page.evaluate(() => Reveal.getState());
  await context.close();
  if (state.indexh <= 0) throw new Error("Reveal touch navigation did not advance");
  return state;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = JSON.parse(await fs.readFile(args.fixtures, "utf8"));
  const selectedEngines = args.engine
    ? new Set(args.engine.split(",").map((name) => name.trim()))
    : null;
  if (selectedEngines) {
    for (const engine of selectedEngines) {
      if (!(engine in engines)) throw new Error(`Unknown browser engine: ${engine}`);
    }
  }
  if (!/^[0-9a-f]{40}$/i.test(config.baseline_sha ?? "")) {
    throw new Error("Fixture manifest must contain the 40-character B0 SHA");
  }
  if (!Array.isArray(config.presentations) || !config.presentations.length) {
    throw new Error("Fixture manifest must contain presentation contracts");
  }
  if (!config.presentation_behavior) {
    throw new Error("Fixture manifest must contain Reveal behavior");
  }
  const results = [];
  const presentationSnapshots = [];
  const out = path.resolve(args.out);
  await fs.mkdir(out, { recursive: true });
  const baselineServer = await serve(path.resolve(args.baseline));
  const candidateServer = await serve(path.resolve(args.candidate));

  function addResult(result) {
    results.push(result);
  }

  try {
    for (const [engineName, browserType] of Object.entries(engines).filter(
      ([name]) => !selectedEngines || selectedEngines.has(name),
    )) {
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
                });
              } finally {
                pageErrors.length = 0;
                failedRequests.length = 0;
              }
            }
            await context.close();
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
            await summary.click();
            if ((await flip.getAttribute("open")) === null) {
              throw new Error("Native avatar QR did not open");
            }
            await summary.click();
            if ((await flip.getAttribute("open")) !== null) {
              throw new Error("Native avatar QR did not close");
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
          await noJsContext.close();

          const presentationContext = await browser.newContext({
            viewport: { width: 1024, height: 768 },
            serviceWorkers: "block",
            colorScheme: "dark",
          });
          const route = routeBlocker(server.origin);
          await presentationContext.route("**/*", route);
          const presentationPage = await presentationContext.newPage();
          for (const fixture of config.presentations) {
            try {
              const response = await presentationPage.goto(
                `${server.origin}${fixture.route}`,
                { waitUntil: "load", timeout: 30_000 },
              );
              if (!response?.ok()) throw new Error(`HTTP failed: ${fixture.route}`);
              await waitForReveal(presentationPage);
              const snapshot = await presentationSnapshot(presentationPage);
              assertSnapshotMatchesFixture(
                snapshot,
                fixture,
                config.presentation_behavior,
              );
              if (
                site === "candidate" &&
                fixture.route.endsWith("/fsharp-static-site-demo/")
              ) {
                await presentationPage
                  .locator(".content-actions-toolbar")
                  .screenshot({
                    path: path.join(
                      out,
                      `${site}-${engineName}-presentation-toolbar.png`,
                    ),
                  });
              }
              presentationSnapshots.push({
                engine: engineName,
                site,
                route: fixture.route,
                snapshot: compactPresentationSnapshot(snapshot),
              });
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768",
                route: fixture.route,
                check: "presentation-contract",
                status: "PASS",
                slide_counts: {
                  horizontal: snapshot.horizontalSlides,
                  total: snapshot.totalSlides,
                  vertical_by_horizontal: snapshot.verticalByHorizontal,
                },
              });
            } catch (error) {
              await presentationPage
                .screenshot({
                  path: path.join(
                    out,
                    `FAIL-${site}-${engineName}-presentation-${fixture.route
                      .split("/")
                      .filter(Boolean)
                      .at(-1)}.png`,
                  ),
                  fullPage: false,
                })
                .catch(() => {});
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768",
                route: fixture.route,
                check: "presentation-contract",
                status: "FAIL",
                error: String(error),
              });
            }
          }

          const interactionFixture =
            config.presentations.find((fixture) =>
              fixture.route.endsWith("/fsharp-static-site-demo/"),
            ) ?? config.presentations[0];
          try {
            const interaction = await checkRevealInteractions(
              presentationPage,
              `${server.origin}${interactionFixture.route}`,
              out,
              `${site}-${engineName}-presentation`,
              interactionFixture.rendered_slide_count.total,
            );
            addResult({
              site,
              engine: engineName,
              viewport: "1024x768",
              route: interactionFixture.route,
              check: "presentation-interactions",
              status: "PASS",
              fullscreen: interaction.fullscreen,
              print: interaction.print,
            });
            const touchState = await checkRevealTouch(
              browser,
              server.origin,
              interactionFixture.route,
              route,
            );
            addResult({
              site,
              engine: engineName,
              viewport: "390x844-touch",
              route: interactionFixture.route,
              check: "presentation-touch",
              status: "PASS",
              state: touchState,
            });
          } catch (error) {
            addResult({
              site,
              engine: engineName,
              viewport: "1024x768",
              route: interactionFixture.route,
              check: "presentation-interactions",
              status: "FAIL",
              error: String(error),
            });
          }

          if (site === "candidate") {
            try {
              for (const route of [
                config.routes.home,
                config.routes.presentations,
              ]) {
                await presentationPage.goto(`${server.origin}${route}`, {
                  waitUntil: "load",
                  timeout: 30_000,
                });
                const leakedAssets = await presentationPage.evaluate(() =>
                  Array.from(
                    document.querySelectorAll(
                      'link[href*="/revealjs/"],script[src*="/revealjs/"],link[href$="/presentation-layouts.css"]',
                    ),
                  ).map((node) => node.getAttribute("href") ?? node.getAttribute("src")),
                );
                if (leakedAssets.length) {
                  throw new Error(
                    `Reveal assets leaked outside player page ${route}: ${leakedAssets}`,
                  );
                }
              }
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768",
                route: config.routes.presentations,
                check: "presentation-css-scope",
                status: "PASS",
              });
            } catch (error) {
              addResult({
                site,
                engine: engineName,
                viewport: "1024x768",
                route: config.routes.presentations,
                check: "presentation-css-scope",
                status: "FAIL",
                error: String(error),
              });
            }
          }
          await presentationContext.close();

        }
        for (const fixture of config.presentations) {
          const baseline = presentationSnapshots.find(
            (item) =>
              item.engine === engineName &&
              item.site === "baseline" &&
              item.route === fixture.route,
          );
          const candidate = presentationSnapshots.find(
            (item) =>
              item.engine === engineName &&
              item.site === "candidate" &&
              item.route === fixture.route,
          );
          if (!baseline || !candidate) continue;
          const same = JSON.stringify(baseline.snapshot) === JSON.stringify(candidate.snapshot);
          addResult({
            site: "candidate",
            engine: engineName,
            viewport: "1024x768",
            route: fixture.route,
            check: "presentation-player-parity",
            status: same ? "PASS" : "FAIL",
            ...(same
              ? {}
              : {
                  error: "Rendered Reveal player contract differs from baseline",
                  baseline: baseline.snapshot,
                  candidate: candidate.snapshot,
                }),
          });
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    await baselineServer.close();
    await candidateServer.close();
  }

  const counts = Object.fromEntries(
    ["PASS", "FAIL", "NOT RUN"].map((status) => [
      status,
      results.filter((result) => result.status === status).length,
    ]),
  );
  const normalizedFailure = (result) =>
    `${result.engine}|${result.viewport}|${result.route}|${(result.error ?? "")
      .replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:<port>")}`;
  const baselineFailures = new Set(
    results
      .filter((result) => result.site === "baseline" && result.status === "FAIL")
      .map(normalizedFailure),
  );
  const repeatedBaselineFailures = results.filter(
    (result) =>
      result.site === "candidate" &&
      result.status === "FAIL" &&
      baselineFailures.has(normalizedFailure(result)),
  );
  const report = {
    status:
      counts["NOT RUN"] ||
      !results.length ||
      results.some(
        (result) =>
          result.site === "candidate" &&
          result.status === "FAIL" &&
          !repeatedBaselineFailures.includes(result),
      )
        ? "FAIL"
        : "PASS",
    baseline_sha: config.baseline_sha,
    counts,
    pre_existing_failures: repeatedBaselineFailures.map((result) => ({
      ...result,
      comparison: "same baseline and candidate failure",
    })),
    presentation_snapshots: presentationSnapshots,
    results,
    scope:
      "Static B0 smoke plus scoped Reveal player parity: route/viewport/engine/no-JS/keyboard/touch/fullscreen/overview/print. Hosting, accessibility, performance, QR decoding, PWA, and live protocol/API behavior require later gates.",
  };
  await fs.writeFile(
    path.join(out, "report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(report.status, counts);
  process.exitCode = report.status === "PASS" ? 0 : 1;
}

main().catch(async (error) => {
  console.error("ERROR", error);
  process.exitCode = 1;
});
