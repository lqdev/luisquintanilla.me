#!/usr/bin/env node

import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium, firefox, webkit } from "playwright";

const engines = { chromium, firefox, webkit };
const appearances = ["system", "day", "night"].flatMap((lighting) =>
  ["standard", "field"].map((presentation) => ({ lighting, presentation })),
);
const routeNames = [
  "home",
  "search",
  "article",
  "reply",
  "reviews",
  "media",
  "memex-index",
  "memex-graph",
  "presentation-detail",
  "travel-guide",
  "text-only",
];
const appearanceCoreRoutes = new Set(["home", "article", "design"]);
const viewports = [
  { label: "desktop", width: 1440, height: 900 },
  { label: "mobile", width: 390, height: 844 },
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
  ".mjs": "text/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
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
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(urlPath, "http://local").pathname);
  } catch {
    return null;
  }
  const direct = path.resolve(root, pathname.replace(/^\/+/, ""));
  const rootPath = path.resolve(root);
  if (direct !== rootPath && !direct.startsWith(`${rootPath}${path.sep}`)) return null;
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
      console.error(`Accessibility server request failed for ${request.url}:`, error);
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

function localOnly(origin) {
  return async (route) => {
    const request = route.request();
    if (
      !request.url().startsWith(`${origin}/`) &&
      request.url() !== origin &&
      !request.url().startsWith("data:") &&
      !request.url().startsWith("blob:")
    ) {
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
  const fixtures = JSON.parse(await fs.readFile(args.fixtures, "utf8"));
  const routes = routeNames.map((name) => [name, fixtures.routes[name]]).filter(
    ([, route]) => typeof route === "string",
  );
  for (const [name, route] of [
    ["explore", "/explore/"],
    ["featured", "/featured/"],
    ["design", "/design/"],
  ]) {
    if (await resolveFile(path.resolve(args.public), route)) routes.push([name, route]);
  }
  if (!routes.length) throw new Error("No accessibility routes were resolved");

  const out = path.resolve(args.out);
  await fs.mkdir(out, { recursive: true });
  const server = await serve(path.resolve(args.public));
  const results = [];
  const requestedEngines = process.env.REDESIGN_ENGINES
    ? process.env.REDESIGN_ENGINES.split(",").map((name) => name.trim())
    : Object.keys(engines);
  const reportPath = path.join(out, "report.json");
  const writeProgress = async () => {
    const counts = Object.fromEntries(
      ["PASS", "FAIL", "NOT RUN"].map((status) => [
        status,
        results.filter((result) => result.status === status).length,
      ]),
    );
    await fs.writeFile(
      path.join(out, "report.partial.json"),
      `${JSON.stringify({ counts, results }, null, 2)}\n`,
    );
  };
  try {
    for (const [engineName, browserType] of Object.entries(engines).filter(
      ([name]) => requestedEngines.includes(name),
    )) {
      for (const viewport of viewports) {
        for (const appearance of appearances) {
          const routesForAppearance = routes.filter(([name]) =>
            appearanceCoreRoutes.has(name) ||
            (appearance.lighting === "night" &&
              appearance.presentation === "standard"),
          );
          const chunkSize = engineName === "webkit" ? 1 : routesForAppearance.length;
          for (let offset = 0; offset < routesForAppearance.length; offset += chunkSize) {
            let browser;
            try {
              browser = await browserType.launch({ headless: true });
            } catch (error) {
              results.push({
                engine: engineName,
                viewport: viewport.label,
                lighting: appearance.lighting,
                presentation: appearance.presentation,
                check: "launch",
                status: "NOT RUN",
                error: String(error),
              });
              await writeProgress();
              continue;
            }
            try {
              const context = await browser.newContext({
                viewport: { width: viewport.width, height: viewport.height },
                serviceWorkers: "block",
                colorScheme: appearance.lighting === "day" ? "light" : "dark",
              });
              await context.addInitScript((state) => {
                localStorage.setItem("lighting", state.lighting);
                localStorage.setItem("presentation", state.presentation);
              }, appearance);
              await context.route("**/*", localOnly(server.origin));
              for (const [name, route] of routesForAppearance.slice(
                offset,
                offset + chunkSize,
              )) {
              const page = await context.newPage();
              try {
                const response = await page.goto(`${server.origin}${route}`, {
                  waitUntil: "load",
                  timeout: 30_000,
                });
                if (!response?.ok()) {
                  throw new Error(`HTTP failed for ${route}`);
                }
                await page.evaluate(() => document.fonts?.ready);
                const audit = await new AxeBuilder({ page })
                  .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
                  .analyze();
                if (audit.violations.length) {
                  const violationSummary = audit.violations.map((violation) => ({
                    id: violation.id,
                    impact: violation.impact,
                    help: violation.help,
                    targets: violation.nodes
                      .slice(0, 10)
                      .flatMap((node) => node.target),
                  }));
                  throw Object.assign(
                    new Error(
                      violationSummary
                        .map(
                          (violation) =>
                            `${violation.id}=${violation.targets.length}`,
                        )
                        .join(", "),
                    ),
                    { violations: violationSummary },
                  );
                }
                results.push({
                  engine: engineName,
                  viewport: viewport.label,
                  lighting: appearance.lighting,
                  presentation: appearance.presentation,
                  route,
                  check: name,
                  status: "PASS",
                  violations: 0,
                });
                await writeProgress();
                if (name === "home" || name === "design") {
                  await page.screenshot({
                    path: path.join(
                      out,
                      `${engineName}-${viewport.label}-${appearance.lighting}-${appearance.presentation}-${name}.png`,
                    ),
                    fullPage: false,
                  });
                }
              } catch (error) {
                results.push({
                  engine: engineName,
                  viewport: viewport.label,
                  lighting: appearance.lighting,
                  presentation: appearance.presentation,
                  route,
                  check: name,
                  status: "FAIL",
                  error: String(error),
                  violations: error.violations ?? null,
                });
                await page.screenshot({
                  path: path.join(
                    out,
                    `FAIL-${engineName}-${viewport.label}-${appearance.lighting}-${appearance.presentation}-${name}.png`,
                  ),
                  fullPage: false,
                }).catch(() => {});
                await writeProgress();
              } finally {
                await page.close();
              }
              }
              await context.close();
            } finally {
              await browser.close();
            }
          }
        }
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
    status: counts.FAIL || counts["NOT RUN"] ? "FAIL" : "PASS",
    counts,
    appearances,
    route_count: routes.length,
    results,
    manual_gates: [
      {
        check: "screen-reader",
        status: "NOT RUN",
        reason: "Manual assistive-technology hardware/session is unavailable.",
      },
    ],
  };
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(report.status, counts);
  process.exitCode = report.status === "PASS" ? 0 : 1;
}

main().catch((error) => {
  console.error("ERROR", error);
  process.exitCode = 1;
});
