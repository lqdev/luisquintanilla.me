#!/usr/bin/env node

import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const routeNames = [
  "home",
  "search",
  "article",
  "review-detail",
  "media-detail",
  "memex-index",
  "memex-graph",
  "presentation-detail",
  "travel-guide",
];
const mimeTypes = {
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    if (!argv[index]?.startsWith("--") || argv[index + 1] === undefined) {
      throw new Error(`Invalid argument near ${argv[index] ?? "end"}`);
    }
    args[argv[index].slice(2)] = argv[index + 1];
  }
  for (const required of ["public", "fixtures", "out"]) {
    if (!args[required]) throw new Error(`Missing --${required}`);
  }
  return args;
}

async function resolveFile(root, urlPath) {
  const relative = decodeURIComponent(new URL(urlPath, "http://local").pathname)
    .replace(/^\/+/, "");
  const direct = path.resolve(root, relative);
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

async function collect(page, origin, route) {
  const start = Date.now();
  await page.goto(`${origin}${route}`, { waitUntil: "load", timeout: 30_000 });
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(1_000);
  return {
    wall_ms: Date.now() - start,
    ...(await page.evaluate(() => {
      const navigation = performance.getEntriesByType("navigation")[0];
      const resources = performance.getEntriesByType("resource");
      return {
        transfer_bytes: (navigation?.transferSize ?? 0) +
          resources.reduce((sum, resource) => sum + (resource.transferSize ?? 0), 0),
        request_count: 1 + resources.length,
        dom_content_loaded_ms: navigation?.domContentLoadedEventEnd ?? null,
        load_ms: navigation?.loadEventEnd ?? null,
        first_contentful_paint_ms:
          performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null,
        largest_contentful_paint_ms: globalThis.__releaseLcp ?? null,
        cumulative_layout_shift: globalThis.__releaseCls ?? null,
        interaction_to_next_paint_ms: globalThis.__releaseInp ?? null,
        long_task_count: globalThis.__releaseLongTasks ?? 0,
      };
    })),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fixtures = JSON.parse(await fs.readFile(args.fixtures, "utf8"));
  const routes = routeNames.map((name) => [name, fixtures.routes[name]]).filter(
    ([, route]) => typeof route === "string",
  );
  if (!routes.length) throw new Error("No performance routes were resolved");
  const out = path.resolve(args.out);
  await fs.mkdir(out, { recursive: true });
  const server = await serve(path.resolve(args.public));
  const results = [];
  let browser;
  try {
    try {
      browser = await chromium.launch({ headless: true });
    } catch (error) {
      results.push({ check: "launch", status: "NOT RUN", error: String(error) });
    }
    if (browser) {
      for (const [name, route] of routes) {
        const context = await browser.newContext({
          viewport: { width: 1440, height: 900 },
          serviceWorkers: "block",
          colorScheme: "dark",
        });
        await context.route("**/*", async (routeRequest) => {
          const url = routeRequest.request().url();
          if (
            url.startsWith(`${server.origin}/`) ||
            url === server.origin ||
            url.startsWith("data:") ||
            url.startsWith("blob:")
          ) {
            await routeRequest.continue();
          } else {
            await routeRequest.abort("blockedbyclient");
          }
        });
        await context.addInitScript(() => {
          globalThis.__releaseLcp = null;
          globalThis.__releaseCls = 0;
          globalThis.__releaseInp = null;
          globalThis.__releaseLongTasks = 0;
          new PerformanceObserver((list) => {
            const entries = list.getEntries();
            globalThis.__releaseLcp = entries.at(-1)?.startTime ?? null;
          }).observe({ type: "largest-contentful-paint", buffered: true });
          new PerformanceObserver((list) => {
            globalThis.__releaseCls += list
              .getEntries()
              .filter((entry) => !entry.hadRecentInput)
              .reduce((sum, entry) => sum + entry.value, 0);
          }).observe({ type: "layout-shift", buffered: true });
          new PerformanceObserver((list) => {
            const values = list.getEntries()
              .filter((entry) => entry.duration != null)
              .map((entry) => entry.duration);
            if (values.length) globalThis.__releaseInp = Math.max(...values);
          }).observe({ type: "event", buffered: true, durationThreshold: 16 });
          new PerformanceObserver((list) => {
            globalThis.__releaseLongTasks += list.getEntries().length;
          }).observe({ type: "longtask", buffered: true });
        });
        const page = await context.newPage();
        try {
          await context.tracing.start({ screenshots: true, snapshots: true });
          const cold = await collect(page, server.origin, route);
          const warm = await collect(page, server.origin, route);
          await page.screenshot({
            path: path.join(out, `${name}.png`),
            fullPage: false,
          });
          results.push({ route, check: name, status: "PASS", cold, warm });
        } catch (error) {
          results.push({ route, check: name, status: "FAIL", error: String(error) });
        } finally {
          await context.tracing.stop({ path: path.join(out, `${name}.zip`) }).catch(() => {});
          await context.close();
        }
      }
      await browser.close();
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
    status: counts.FAIL || counts["NOT RUN"] ? "FAIL" : "PASS",
    counts,
    profile: {
      engine: "chromium",
      viewport: "1440x900",
      network: "local static",
      runs_per_route: 2,
    },
    threshold_gate: {
      status: "NOT RUN",
      reason: "No owner-approved performance thresholds were supplied.",
    },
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
