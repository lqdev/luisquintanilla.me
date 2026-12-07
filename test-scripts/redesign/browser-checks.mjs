#!/usr/bin/env node

import fs from "node:fs/promises";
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

  function addResult(result) {
    results.push(result);
  }

  try {
    for (const [engineName, browserType] of Object.entries(engines)) {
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
  const candidateFailures = results.filter(
    (result) =>
      result.site === "candidate" &&
      (result.status === "FAIL" || result.status === "NOT RUN"),
  );
  const engineLaunchFailures = results.filter(
    (result) =>
      result.check === "launch" &&
      (result.status === "FAIL" || result.status === "NOT RUN"),
  );
  const report = {
    status:
      candidateFailures.length ||
      engineLaunchFailures.length ||
      !results.some((result) => result.site === "candidate")
        ? "FAIL"
        : "PASS",
    baseline_sha: config.baseline_sha,
    counts,
    pre_existing_failures: repeatedBaselineFailures.map((result) => ({
      ...result,
      comparison: "same baseline and candidate failure",
    })),
    results,
    scope:
      "Static B0 smoke: route/viewport/engine/no-JS. Hosting, accessibility, performance, QR decoding, PWA, and interaction depth require later gates.",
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
