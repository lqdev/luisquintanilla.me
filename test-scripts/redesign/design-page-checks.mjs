#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";
import sharp from "sharp";
import jsQR from "jsqr";

const engines = { chromium, firefox, webkit };
const mimeTypes = {
  ".avif": "image/avif",
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function hash(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    if (!argv[index]?.startsWith("--") || argv[index + 1] === undefined) {
      throw new Error(`Invalid argument near ${argv[index] ?? "end"}`);
    }
    args[argv[index].slice(2)] = argv[index + 1];
  }
  for (const required of ["public", "out"]) {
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
    const bytes = await fs.readFile(file);
    response.writeHead(200, {
      "content-type": mimeTypes[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "content-length": bytes.length,
    });
    response.end(request.method === "HEAD" ? undefined : bytes);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function blockExternal(route, origin, remoteFontOrPhoto) {
  const request = route.request();
  const url = request.url();
  const local = url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:");
  if (local) return route.continue();
  if (["font", "image"].includes(request.resourceType())) remoteFontOrPhoto.push(url);
  if (url.startsWith("https://cdn.jsdelivr.net/npm/mermaid/")) {
    return route.fulfill({
      contentType: "text/javascript",
      body: "globalThis.mermaid={initialize(){},init(){},run(){return Promise.resolve();}};",
    });
  }
  return route.abort("blockedbyclient");
}

async function decodeQr(file, size, payload) {
  const bytes = await fs.readFile(file);
  const rendered = await sharp(bytes)
    .resize({ width: size, height: size, fit: "contain", background: "#ffffff" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const decoded = jsQR(
    new Uint8ClampedArray(rendered.data),
    rendered.info.width,
    rendered.info.height,
  );
  assert(decoded?.data === payload, `QR did not decode ${path.basename(file)} at ${size}px: ${decoded?.data ?? "no result"}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const publicRoot = path.resolve(args.public);
  const out = path.resolve(args.out);
  await fs.mkdir(out, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(publicRoot, "design", "manifest.json"), "utf8"));
  const tokens = JSON.parse(await fs.readFile(path.join(publicRoot, "assets", "design", "tokens.json"), "utf8"));
  const tokenCss = await fs.readFile(path.join(publicRoot, "assets", "css", "custom", "desert-observatory-tokens.css"), "utf8");
  const foundation = JSON.parse(await fs.readFile(path.join(publicRoot, "assets", "design", "asset-manifest.json"), "utf8"));
  const foundationByPath = new Map(foundation.assets.map((asset) => [asset.path, asset]));
  const results = [];

  const selectors = {
    night: ':root[data-theme="night"]',
    day: ':root[data-theme="day"]',
    "night-field": ':root[data-theme="night"][data-mode="field"]',
    "day-field": ':root[data-theme="day"][data-mode="field"]',
  };
  for (const [palette, colors] of Object.entries(tokens.palettes)) {
    const selectorIndex = tokenCss.indexOf(selectors[palette]);
    assert(selectorIndex >= 0, `Missing CSS token selector for ${palette}`);
    const blockStart = tokenCss.indexOf("{", selectorIndex);
    const blockEnd = tokenCss.indexOf("}", blockStart);
    const block = tokenCss.slice(blockStart + 1, blockEnd);
    for (const [token, value] of Object.entries(colors)) {
      assert(
        block.includes(`--${token}: ${value};`),
        `CSS token ${palette}.${token} does not match the token manifest`,
      );
    }
  }

  for (const asset of manifest.assets) {
    const file = path.join(publicRoot, asset.path.replace(/^\/+/, ""));
    const bytes = await fs.readFile(file);
    assert(bytes.length === asset.bytes, `${asset.path} byte count mismatch`);
    assert(hash(bytes) === asset.sha256, `${asset.path} SHA-256 mismatch`);
    if (foundationByPath.has(asset.path)) {
      const source = foundationByPath.get(asset.path);
      assert(source.sha256 === asset.sha256, `${asset.path} departed from the shared manifest hash`);
      assert(JSON.stringify(source.dimensions ?? null) === JSON.stringify(asset.dimensions ?? null), `${asset.path} dimensions departed from the shared manifest`);
    }
    if ([".png", ".jpg", ".webp", ".avif"].includes(path.extname(file).toLowerCase())) {
      const metadata = await sharp(bytes).metadata();
      assert(metadata.width === asset.dimensions?.width, `${asset.path} width mismatch`);
      assert(metadata.height === asset.dimensions?.height, `${asset.path} height mismatch`);
    }
    if (path.extname(file).toLowerCase() === ".svg") {
      const svg = bytes.toString("utf8");
      assert(svg.includes(`viewBox="${asset.dimensions.viewBox}"`), `${asset.path} viewBox mismatch`);
    }
    if (path.extname(file).toLowerCase() === ".woff2") {
      assert(bytes.subarray(0, 4).toString("ascii") === "wOF2", `${asset.path} is not WOFF2`);
    }
  }

  const qrDefinitions = manifest.assets.filter((asset) => asset.payload);
  for (const definition of qrDefinitions) {
    for (const size of definition.decodeSizes) {
      await decodeQr(
        path.join(publicRoot, definition.path.replace(/^\/+/, "")),
        size,
        definition.payload,
      );
    }
  }
  assert(qrDefinitions.length === 4, "Expected two SVG and two PNG QR proofs");
  results.push({ check: "manifest bytes, hashes, dimensions, and QR decoding", status: "PASS" });
  results.push({ check: "CSS token definitions align with palette manifest", status: "PASS" });

  const server = await serve(publicRoot);
  const addResult = (engine, check, status = "PASS", error = null) => {
    results.push({ engine, check, status, ...(error ? { error } : {}) });
  };

  try {
    for (const [engine, browserType] of Object.entries(engines)) {
      let browser;
      try {
        browser = await browserType.launch({ headless: true });
      } catch (error) {
        addResult(engine, "launch", "NOT RUN", String(error));
        continue;
      }

      try {
        for (const [lighting, presentation] of [
          ["night", "standard"],
          ["day", "standard"],
          ["night", "field"],
          ["day", "field"],
        ]) {
          const remoteFontOrPhoto = [];
          const context = await browser.newContext({
            viewport: { width: 1440, height: 900 },
            serviceWorkers: "block",
          });
          await context.route("**/*", (route) => blockExternal(route, server.origin, remoteFontOrPhoto));
          const page = await context.newPage();
          const pageErrors = [];
          const failedLocal = [];
          page.on("pageerror", (error) => pageErrors.push(String(error)));
          page.on("response", (response) => {
            if (response.url().startsWith(`${server.origin}/`) && response.status() >= 400) {
              failedLocal.push([response.status(), response.url()]);
            }
          });
          const response = await page.goto(`${server.origin}/design/`, { waitUntil: "load" });
          assert(response?.ok(), `/design/ failed under ${engine}`);
          await page.evaluate(
            ({ lightingValue, presentationValue }) => {
              document.documentElement.dataset.lighting = lightingValue;
              document.documentElement.dataset.presentation = presentationValue;
              document.documentElement.dataset.mode = presentationValue;
              document.documentElement.dataset.theme = lightingValue;
              document.body.dataset.theme = lightingValue === "night" ? "dark" : "light";
            },
            { lightingValue: lighting, presentationValue: presentation },
          );
          const contrastRegion = page.getByRole("region", { name: "Design contrast matrix" });
          assert(await contrastRegion.count() === 1, "Contrast matrix is not exposed as a named region");
          assert(
            await contrastRegion.getAttribute("tabindex") === "0",
            "Contrast matrix is not keyboard focusable",
          );
          await contrastRegion.focus();
          await page.keyboard.press("Tab");
          await page.keyboard.press("Shift+Tab");
          assert(
            await contrastRegion.evaluate((node) => node === document.activeElement),
            "Keyboard focus cannot return to the contrast matrix",
          );
          assert(
            await contrastRegion.evaluate((node) => node.matches(":focus-visible")),
            "Contrast matrix has no keyboard-visible focus state",
          );
          const focusIndicator = await contrastRegion.evaluate((node) => {
            const style = getComputedStyle(node);
            return {
              color: style.outlineColor,
              style: style.outlineStyle,
              width: style.outlineWidth,
            };
          });
          assert(
            focusIndicator.style !== "none"
              && focusIndicator.width !== "0px"
              && focusIndicator.color !== "transparent"
              && focusIndicator.color !== "rgba(0, 0, 0, 0)",
            "Contrast matrix has no visible keyboard focus indicator",
          );
          const codeExample = page.locator(".design-type-mono pre code.hljs");
          assert(await codeExample.count() === 1, "Highlighted code example is missing");
          assert(
            await codeExample.getAttribute("tabindex") === "0",
            "Scrollable highlighted code is not keyboard focusable",
          );
          const codeOverflow = await codeExample.evaluate((node) => getComputedStyle(node).overflowX);
          assert(
            codeOverflow === "auto" || codeOverflow === "scroll",
            `Highlighted code is not the horizontal scroll region (${codeOverflow})`,
          );
          await codeExample.focus();
          await page.keyboard.press("Tab");
          await page.keyboard.press("Shift+Tab");
          assert(
            await codeExample.evaluate((node) => node === document.activeElement),
            "Keyboard focus cannot return to highlighted code",
          );
          assert(
            await codeExample.evaluate((node) => node.matches(":focus-visible")),
            "Highlighted code has no keyboard-visible focus state",
          );
          const codeFocusIndicator = await codeExample.evaluate((node) => {
            const style = getComputedStyle(node);
            return {
              color: style.outlineColor,
              style: style.outlineStyle,
              width: style.outlineWidth,
            };
          });
          assert(
            codeFocusIndicator.style !== "none"
              && codeFocusIndicator.width !== "0px"
              && codeFocusIndicator.color !== "transparent"
              && codeFocusIndicator.color !== "rgba(0, 0, 0, 0)",
            "Highlighted code has no visible keyboard focus indicator",
          );
          const swatches = await page.locator(".design-swatch").evaluateAll((nodes) =>
            nodes.map((node) => ({
              palette: node.closest("[data-palette]")?.getAttribute("data-palette"),
              token: node.getAttribute("data-token"),
              expected: node.getAttribute("data-value"),
              actual: getComputedStyle(node.querySelector(".design-swatch-color")).backgroundColor,
            })),
          );
          for (const swatch of swatches) {
            const expected = tokens.palettes[swatch.palette]?.[swatch.token];
            assert(expected === swatch.expected, `Token drift for ${swatch.palette}.${swatch.token}`);
            assert(swatch.actual !== "rgba(0, 0, 0, 0)", `Swatch did not render for ${swatch.palette}.${swatch.token}`);
          }
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2);
          assert(!overflow, `Desktop horizontal overflow in ${lighting}/${presentation}`);
          assert(remoteFontOrPhoto.length === 0, `Remote font/photo requests: ${remoteFontOrPhoto.join(", ")}`);
          assert(pageErrors.length === 0, `Page errors: ${pageErrors.join("; ")}`);
          assert(failedLocal.length === 0, `Failed local requests: ${JSON.stringify(failedLocal)}`);
          await page.screenshot({
            path: path.join(out, `${engine}-design-${lighting}-${presentation}.png`),
            fullPage: false,
          });
          await context.close();
          addResult(engine, `${lighting}/${presentation} theme and local assets`);
        }

        for (const width of [768, 390, 320]) {
          const context = await browser.newContext({
            viewport: { width, height: width === 320 ? 800 : 844 },
            serviceWorkers: "block",
          });
          await context.route("**/*", async (route) => {
            const remote = [];
            await blockExternal(route, server.origin, remote);
            assert(remote.length === 0, `Remote font/photo request at ${width}px: ${remote}`);
          });
          const page = await context.newPage();
          await page.goto(`${server.origin}/design/`, { waitUntil: "load" });
          const overflow = await page.evaluate(() => ({
            page: document.documentElement.scrollWidth > innerWidth + 2,
            elements: [...document.querySelectorAll("body *")]
              .filter((node) => {
                const rect = node.getBoundingClientRect();
                return rect.right > innerWidth + 2 || rect.left < -2;
              })
              .slice(0, 12)
              .map((node) => ({
                tag: node.tagName.toLowerCase(),
                className: String(node.className),
                right: Math.round(node.getBoundingClientRect().right),
                left: Math.round(node.getBoundingClientRect().left),
              })),
          }));
          assert(!overflow.page, `${width}px viewport overflows: ${JSON.stringify(overflow.elements)}`);
          await page.screenshot({
            path: path.join(out, `${engine}-design-${width}.png`),
            fullPage: false,
          });
          await context.close();
          addResult(engine, `${width}px responsive layout`);
        }

        const noJsContext = await browser.newContext({
          javaScriptEnabled: false,
          viewport: { width: 390, height: 844 },
          serviceWorkers: "block",
        });
        await noJsContext.route("**/*", (route) => blockExternal(route, server.origin, []));
        const noJsPage = await noJsContext.newPage();
        await noJsPage.goto(`${server.origin}/design/`, { waitUntil: "load" });
        const downloadHrefs = await noJsPage.locator("a[download]").evaluateAll((links) =>
          [...new Set(links.map((link) => link.getAttribute("href")))],
        );
        for (const asset of manifest.assets) {
          assert(downloadHrefs.includes(asset.path), `No-JS page is missing download ${asset.path}`);
          const response = await noJsContext.request.get(`${server.origin}${asset.path}`);
          assert(response.ok(), `No-JS download failed: ${asset.path}`);
          assert(
            response.headers()["content-type"]?.startsWith(asset.mediaType),
            `${asset.path} served as ${response.headers()["content-type"]}, expected ${asset.mediaType}`,
          );
        }
        assert(await noJsPage.locator(".design-qr-card").count() === 2, "No-JS QR cards are missing");
        await noJsContext.close();
        addResult(engine, "no-JS downloads, payload proof, and MIME");

        const printContext = await browser.newContext({
          viewport: { width: 816, height: 1056 },
          serviceWorkers: "block",
        });
        await printContext.route("**/*", (route) => blockExternal(route, server.origin, []));
        const printPage = await printContext.newPage();
        await printPage.goto(`${server.origin}/design/`, { waitUntil: "load" });
        await printPage.emulateMedia({ media: "print" });
        assert(!(await printPage.locator(".site-header").isVisible()), "Print still shows the shared header");
        assert(!(await printPage.locator(".design-jump-links").isVisible()), "Print still shows navigation-only jump links");
        await printPage.screenshot({
          path: path.join(out, `${engine}-design-print.png`),
          fullPage: true,
        });
        await printContext.close();
        addResult(engine, "print layout");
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
  const report = { status: counts.FAIL || counts["NOT RUN"] ? "FAIL" : "PASS", counts, results };
  await fs.writeFile(path.join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(report.status, counts);
  process.exitCode = report.status === "PASS" ? 0 : 1;
}

main().catch((error) => {
  console.error("ERROR", error);
  process.exitCode = 1;
});
