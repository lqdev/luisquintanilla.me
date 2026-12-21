#!/usr/bin/env node

import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";

const engines = { chromium, firefox, webkit };
const mimeTypes = {
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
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

async function contextFor(browser, origin, options = {}) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1440, height: 900 },
    ...options,
  });
  await context.route("**/*", blockRequests(origin));
  return context;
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
          assert(await page.locator(".home-explore-sidebar").isVisible(), "Desktop Explore sidebar is hidden");
          assert(await page.locator(".desert-nav").count() === 0, "Legacy sidebar shell remains");
          assert(await page.locator(".mobile-toggle").count() === 0, "Legacy mobile shell remains");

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

        await record(engine, "mobile visibility and no horizontal overflow", async () => {
          const context = await contextFor(browser, server.origin, {
            viewport: { width: 320, height: 800 },
          });
          const page = await context.newPage();
          await page.goto(`${server.origin}/`, { waitUntil: "load" });
          assert(
            (await page.locator(".home-explore-sidebar").count()) === 1,
            "Homepage must contain one shared sidebar source",
          );
          assert(
            !(await page.locator(".home-explore-sidebar").isVisible()),
            "Homepage sidebar must be desktop-only",
          );
          assert(await page.locator(".site-header-nav").isVisible(), "Mobile header navigation is hidden");
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2);
          assert(!overflow, "Mobile page overflows horizontally");
          await page.screenshot({ path: path.join(out, `${engine}-mobile-home.png`) });
          await context.close();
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
