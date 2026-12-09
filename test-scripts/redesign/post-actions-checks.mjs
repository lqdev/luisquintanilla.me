import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";

const contentPrefixes = [
  "posts",
  "notes",
  "responses",
  "bookmarks",
  "reviews",
  "media",
  "resources/snippets",
  "resources/wiki",
  "resources/ai-memex",
  "resources/presentations",
  "collections/albums",
  "collections/playlists",
  "marketplace",
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function firstDetailRoute(root, prefix) {
  const directory = path.join(root, ...prefix.split("/"));
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const detail = entries.find((entry) => entry.isDirectory() && entry.name !== "feed");
  if (!detail) throw new Error(`No detail route for ${prefix}`);
  const index = path.join(directory, detail.name, "index.html");
  await fs.access(index);
  return `/${prefix}/${detail.name}/`;
}

async function walkSvgFiles(directory, relative = "") {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const nextRelative = path.posix.join(relative.replaceAll("\\", "/"), entry.name);
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walkSvgFiles(absolute, nextRelative));
    if (entry.isFile() && entry.name.endsWith(".svg")) files.push(nextRelative);
  }
  return files;
}

function routeBlocker(origin) {
  return async (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith("https://cdn.jsdelivr.net/npm/mermaid/")) {
      await route.fulfill({
        contentType: "text/javascript",
        body: "globalThis.mermaid={initialize(){},init(){},run(){return Promise.resolve();}};",
      });
      return;
    }
    if (!url.startsWith(`${origin}/`) && url !== origin && !url.startsWith("data:") && !url.startsWith("blob:")) {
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

async function record(addResult, engine, check, operation, diagnostics) {
  try {
    await operation();
    addResult({
      engine,
      check,
      site: "candidate",
      viewport: "interaction",
      status: "PASS",
      ...(diagnostics ? { diagnostics } : {}),
    });
  } catch (error) {
    addResult({
      engine,
      check,
      site: "candidate",
      viewport: "interaction",
      status: "FAIL",
      error: String(error),
      ...(diagnostics ? { diagnostics } : {}),
    });
  }
}

async function installJsQr(page, jsQrPath) {
  await page.addScriptTag({ path: jsQrPath });
  await page.waitForFunction(() => typeof window.jsQR === "function");
}

async function decodeSvg(page, source, expected, size) {
  return page.evaluate(async ({ source, expected, size }) => {
    const image = new Image();
    image.decoding = "sync";
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, size, size);
    context.drawImage(image, 0, 0, size, size);
    const pixels = context.getImageData(0, 0, size, size);
    const decoded = window.jsQR(pixels.data, size, size, {
      inversionAttempts: "dontInvert",
    });
    if (!decoded) throw new Error(`QR did not decode at ${size}px`);
    if (decoded.data !== expected) {
      throw new Error(`QR payload mismatch at ${size}px: ${decoded.data}`);
    }
    return decoded.data;
  }, { source, expected, size });
}

async function setClipboardAndShare(page, shareMode = "success", canShare = true, clipboardMode = "success") {
  await page.evaluate(({ shareMode, canShare, clipboardMode }) => {
    window.__actionCalls = { copy: 0, share: 0, copied: null, shared: null, exec: 0 };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.__actionCalls.copy += 1;
          window.__actionCalls.copied = text;
          if (clipboardMode === "denied") {
            throw new DOMException("denied", "NotAllowedError");
          }
        },
      },
    });
    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      value: () => canShare,
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: shareMode === "unsupported"
        ? undefined
        : async (data) => {
            window.__actionCalls.share += 1;
            window.__actionCalls.shared = data;
            if (shareMode === "abort") throw new DOMException("cancel", "AbortError");
            if (shareMode === "error") throw new Error("share failed");
          },
    });
    document.execCommand = () => {
      window.__actionCalls.exec += 1;
      return true;
    };
  }, { shareMode, canShare, clipboardMode });
}

async function testInteractions(page, route, engine, serverOrigin, addResult) {
  await page.goto(`${serverOrigin}${route}`, { waitUntil: "load" });
  const toolbar = page.locator(".post-actions-toolbar").first();
  await toolbar.waitFor();
  const canonical = `https://lqdev.me${route}`;

  await record(addResult, engine, "copy-once-canonical", async () => {
    await setClipboardAndShare(page);
    await toolbar.locator(".copy-permalink-btn").click();
    await page.waitForFunction(() => window.__actionCalls?.copy === 1);
    const calls = await page.evaluate(() => window.__actionCalls);
    assert(calls.copy === 1 && calls.copied === canonical, `Copy count/URL mismatch: ${JSON.stringify(calls)}`);
  });

  await record(addResult, engine, "share-once-canonical", async () => {
    await setClipboardAndShare(page);
    await toolbar.locator(".web-share-btn").click();
    await page.waitForFunction(() => window.__actionCalls?.share === 1);
    const calls = await page.evaluate(() => window.__actionCalls);
    assert(calls.share === 1 && calls.shared.url === canonical && calls.copy === 0, "Share contract mismatch");
  });

  await record(addResult, engine, "share-cancel-no-copy", async () => {
    await setClipboardAndShare(page, "abort");
    await toolbar.locator(".web-share-btn").click();
    await page.waitForFunction(() => window.__actionCalls?.share === 1);
    const calls = await page.evaluate(() => window.__actionCalls);
    assert(calls.copy === 0, "AbortError copied the URL");
  });

  for (const [check, mode, canShare] of [
    ["share-canshare-false", "success", false],
    ["share-unsupported-fallback", "unsupported", true],
    ["share-error-fallback", "error", true],
  ]) {
    await record(addResult, engine, check, async () => {
      await setClipboardAndShare(page, mode, canShare);
      await toolbar.locator(".web-share-btn").click();
      await page.waitForFunction(() => window.__actionCalls?.copy === 1);
      const calls = await page.evaluate(() => window.__actionCalls);
      assert(calls.copy === 1 && calls.copied === canonical, `${check} did not honestly copy once`);
      if (!canShare || mode === "unsupported") assert(calls.share === 0, `${check} invoked native share`);
    });
  }

  await record(addResult, engine, "clipboard-denial-selectable-url", async () => {
    await setClipboardAndShare(page, "success", true, "denied");
    await toolbar.locator(".copy-permalink-btn").click();
    await toolbar.locator(".post-action-url-fallback").waitFor({ state: "visible" });
    const result = await toolbar.locator(".post-action-url-input").evaluate((input) => ({
      value: input.value,
      start: input.selectionStart,
      end: input.selectionEnd,
      calls: window.__actionCalls,
    }));
    assert(result.value === canonical && result.start === 0 && result.end === canonical.length, "Denied clipboard did not reveal/select URL");
    assert(result.calls.copy === 1 && result.calls.exec === 0, "Denied clipboard used a false fallback");
  });

  await record(addResult, engine, "keyboard-copy-and-share-once", async () => {
    await setClipboardAndShare(page);
    await toolbar.locator(".copy-permalink-btn").focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.__actionCalls?.copy === 1);
    await toolbar.locator(".web-share-btn").focus();
    await page.keyboard.press("Space");
    await page.waitForFunction(() => window.__actionCalls?.share === 1);
    const calls = await page.evaluate(() => window.__actionCalls);
    assert(calls.copy === 1 && calls.share === 1, "Keyboard bindings fired more than once");
  });

  await record(addResult, engine, "respond-and-external-source-contract", async () => {
    const respondHref = await toolbar.locator(".respond-action-btn").getAttribute("href");
    assert(respondHref === "#respond", `Detail Respond href mismatch: ${respondHref}`);
    assert(await page.locator("#respond form").count() === 1, "Detail response form anchor missing");
    assert(await page.getByText("Original post", { exact: true }).count() === 0, "Self-link Original post rendered");
  });

  await record(addResult, engine, "exact-response-form-request", async () => {
    const form = page.locator("#respond form");
    const shape = await form.evaluate((element) => ({
      action: element.action,
      method: element.method.toUpperCase(),
      enctype: element.enctype,
      fields: Array.from(element.querySelectorAll("input")).map((field) => ({
        name: field.name,
        type: field.type,
        id: field.id,
        readOnly: field.readOnly,
        required: field.required,
        value: field.type === "submit" ? field.value : "",
      })),
      message: element.textContent.replace(/\s+/g, " ").trim(),
    }));
    assert(shape.action === "https://webmentions.lqdev.tech/api/inbox", "Form endpoint changed");
    assert(shape.method === "POST" && shape.enctype === "application/x-www-form-urlencoded", "Form request semantics changed");
    assert(JSON.stringify(shape.fields) === JSON.stringify([
      { name: "source", type: "url", id: "", readOnly: false, required: true, value: "" },
      { name: "", type: "submit", id: "", readOnly: false, required: false, value: "Send" },
      { name: "target", type: "hidden", id: "webmention-target", readOnly: true, required: false, value: "" },
    ]), "Form fields changed");
    assert(shape.message.includes("Send me a message or webmention"), "Response message changed");

    const requests = [];
    await page.route("https://webmentions.lqdev.tech/api/inbox", async (intercepted) => {
      requests.push({
        method: intercepted.request().method(),
        data: intercepted.request().postData(),
      });
      await intercepted.fulfill({ status: 200, contentType: "text/html", body: "<p>Mocked</p>" });
    });
    await form.locator('input[name="source"]').fill("https://example.test/source");
    await Promise.all([
      page.waitForURL("https://webmentions.lqdev.tech/api/inbox"),
      form.locator('input[type="submit"]').click(),
    ]);
    assert(requests.length === 1 && requests[0].method === "POST", "Expected one mocked POST");
    const body = new URLSearchParams(requests[0].data);
    assert(body.get("source") === "https://example.test/source", "Source field request mismatch");
    assert(body.get("target") === `${serverOrigin}${route}`, "Target field request mismatch");
  });
}

async function testTimeline(page, engine, serverOrigin, homeRoute, addResult) {
  await page.goto(`${serverOrigin}${homeRoute}`, { waitUntil: "load" });
  await record(addResult, engine, "initial-timeline-toolbar", async () => {
    const initial = page.locator("#initialContent .content-card .post-actions-toolbar");
    assert(await initial.count() > 0, "Initial timeline has no shared toolbar");
    assert(await initial.first().locator(".continue-action-btn").getAttribute("aria-label"), "Missing Continue navigation");
    assert((await initial.first().locator(".continue-action-btn").innerText()).includes("Continue"), "Browse navigation label changed");
    assert((await initial.first().locator(".respond-action-btn").getAttribute("href"))?.endsWith("#respond"), "Feed Respond does not point to detail form");
  });

  const diagnostics = engine === "firefox" ? { snapshots: {}, clicks: [], consoleErrors: [], pageErrors: [] } : undefined;
  const onConsole = (message) => {
    if (message.type() === "error") diagnostics?.consoleErrors.push(message.text());
  };
  const onPageError = (error) => diagnostics?.pageErrors.push(String(error));
  if (diagnostics) {
    page.on("console", onConsole);
    page.on("pageerror", onPageError);
  }

  try {
    await record(addResult, engine, "dynamic-timeline-delegation", async () => {
      if (diagnostics) {
        diagnostics.snapshots.beforeMock = await page.evaluate(() => ({
          postActionsBound: document.documentElement.dataset.postActionsBound ?? null,
          isSecureContext: window.isSecureContext,
          clipboardAvailable: Boolean(navigator.clipboard),
          clipboardWriteText: typeof navigator.clipboard?.writeText,
        }));
      }

      await setClipboardAndShare(page);
      if (diagnostics) {
        diagnostics.snapshots.beforeStaticClick = await page.evaluate(() => {
          window.__postActionsCopyCalls = 0;
          window.__mockClipboardWriteCalls = 0;
          window.__postActionsClickTrace = [];

          const copyButton = window.PostActions.copyButton;
          window.PostActions.copyButton = function (button) {
            window.__postActionsCopyCalls += 1;
            return copyButton.call(this, button);
          };

          const writeText = navigator.clipboard.writeText;
          navigator.clipboard.writeText = function (...args) {
            window.__mockClipboardWriteCalls += 1;
            return writeText.apply(this, args);
          };

          document.addEventListener("click", (event) => {
            const target = event.target;
            const match = target instanceof Element
              ? target.closest(".copy-permalink-btn")
              : null;
            if (match) {
              window.__postActionsClickTrace.push({
                target: {
                  tagName: target.tagName,
                  id: target.id,
                  className: typeof target.className === "string" ? target.className : "",
                },
                closestCopyButton: {
                  tagName: match.tagName,
                  className: match.className,
                  isConnected: match.isConnected,
                },
              });
            }
          }, true);

          return {
            postActionsBound: document.documentElement.dataset.postActionsBound ?? null,
            isSecureContext: window.isSecureContext,
            clipboardAvailable: Boolean(navigator.clipboard),
            clipboardWriteText: typeof navigator.clipboard?.writeText,
            postActionsCopyCalls: window.__postActionsCopyCalls,
            mockClipboardWriteCalls: window.__mockClipboardWriteCalls,
          };
        });

        const staticCopy = page.locator("#initialContent .copy-permalink-btn").first();
        await staticCopy.click();
        await page.waitForTimeout(100);
        diagnostics.snapshots.afterStaticClick = await page.evaluate(() => ({
          postActionsBound: document.documentElement.dataset.postActionsBound ?? null,
          isSecureContext: window.isSecureContext,
          clipboardAvailable: Boolean(navigator.clipboard),
          clipboardWriteText: typeof navigator.clipboard?.writeText,
          postActionsCopyCalls: window.__postActionsCopyCalls,
          mockClipboardWriteCalls: window.__mockClipboardWriteCalls,
          actionCopyCalls: window.__actionCalls.copy,
          click: window.__postActionsClickTrace.at(-1) ?? null,
        }));
      }

      const before = await page.locator("#progressiveContent .content-card").count();
      await page.evaluate(async () => {
        const progressive = window.TimelineInterface.progressive;
        progressive.observer?.disconnect();
        progressive.isObserving = true;
        await progressive.loadMoreContent();
      });
      const after = await page.locator("#progressiveContent .content-card").count();
      assert(after > before, `Manual timeline load added no cards (before: ${before}, after: ${after})`);
      const dynamic = page.locator("#progressiveContent .content-card .post-actions-toolbar").last();
      await dynamic.waitFor();
      assert(await dynamic.locator(".copy-permalink-btn").count() === 1, "Dynamic toolbar shape changed");

      if (diagnostics) {
        diagnostics.snapshots.beforeDynamicClick = await page.evaluate(() => {
          window.__postActionsCopyCalls = 0;
          window.__mockClipboardWriteCalls = 0;
          window.__postActionsClickTrace = [];
          window.__actionCalls.copy = 0;
          return {
            postActionsBound: document.documentElement.dataset.postActionsBound ?? null,
            isSecureContext: window.isSecureContext,
            clipboardAvailable: Boolean(navigator.clipboard),
            clipboardWriteText: typeof navigator.clipboard?.writeText,
            dynamicButtonConnected: document.querySelector(
              "#progressiveContent .content-card:last-child .copy-permalink-btn",
            )?.isConnected ?? false,
          };
        });
      }

      await dynamic.locator(".copy-permalink-btn").click();
      if (diagnostics) {
        await page.waitForTimeout(100);
        diagnostics.snapshots.afterDynamicClick = await page.evaluate(() => ({
          postActionsBound: document.documentElement.dataset.postActionsBound ?? null,
          isSecureContext: window.isSecureContext,
          clipboardAvailable: Boolean(navigator.clipboard),
          clipboardWriteText: typeof navigator.clipboard?.writeText,
          postActionsCopyCalls: window.__postActionsCopyCalls,
          mockClipboardWriteCalls: window.__mockClipboardWriteCalls,
          actionCopyCalls: window.__actionCalls.copy,
          click: window.__postActionsClickTrace.at(-1) ?? null,
        }));
        return;
      }

      await page.waitForFunction(() => window.__actionCalls?.copy === 1);
      const calls = await page.evaluate(() => window.__actionCalls);
      assert(calls.copy === 1, "Delegated dynamic copy fired more than once");
      for (const selector of [
        ".copy-permalink-btn",
        ".web-share-btn",
        "details.qr-code-disclosure",
        ".respond-action-btn",
        ".continue-action-btn",
      ]) {
        assert(await dynamic.locator(selector).count() === 1, `Dynamic toolbar missing ${selector}`);
      }
    }, diagnostics);
  } finally {
    if (diagnostics) {
      page.off("console", onConsole);
      page.off("pageerror", onPageError);
    }
  }
}

async function testNoJs(browser, engine, serverOrigin, route, addResult) {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  await context.route("**/*", routeBlocker(serverOrigin));
  const page = await context.newPage();
  try {
    await record(addResult, engine, "no-js-qr-disclosure-download", async () => {
      await page.goto(`${serverOrigin}${route}`, { waitUntil: "load" });
      const disclosure = page.locator("details.qr-code-disclosure").first();
      await disclosure.locator("summary").click();
      assert(await disclosure.getAttribute("open") !== null, "QR disclosure did not open without JS");
      const downloadPromise = page.waitForEvent("download");
      await disclosure.locator(".qr-code-download").click();
      const download = await downloadPromise;
      assert(download.suggestedFilename().endsWith(".svg"), "QR download filename missing");
    });
  } finally {
    await context.close();
  }
}

async function testQrPayloads(page, engine, serverOrigin, candidateRoot, detailRoutes, addResult, qrFixtures, jsQrPath) {
  await installJsQr(page, jsQrPath);

  for (const route of detailRoutes) {
    await page.goto(`${serverOrigin}${route}`, { waitUntil: "load" });
    await installJsQr(page, jsQrPath);
    const image = page.locator("details.qr-code-disclosure img").first();
    const source = await image.getAttribute("src");
    await record(addResult, engine, `qr-item-${route}`, async () => {
      assert(source, `Missing QR for ${route}`);
      await decodeSvg(page, `${serverOrigin}${source}`, `https://lqdev.me${route}`, 240);
    });
  }

  const shortRoute = detailRoutes[0];
  await page.goto(`${serverOrigin}${shortRoute}`, { waitUntil: "load" });
  await installJsQr(page, jsQrPath);
  const shortSource = await page.locator("details.qr-code-disclosure img").first().getAttribute("src");
  for (const size of [160, 240, 320, 740]) {
    await record(addResult, engine, `qr-short-size-${size}`, async () => {
      await decodeSvg(page, `${serverOrigin}${shortSource}`, `https://lqdev.me${shortRoute}`, size);
    });
  }

  for (const fixture of qrFixtures) {
    for (const size of [240, 320, 740]) {
      await record(addResult, engine, `qr-long-size-${size}`, async () => {
        await decodeSvg(page, fixture.source, fixture.payload, size);
      });
    }
  }

  if (engine === "chromium") {
    await record(addResult, engine, "all-generated-qr-payloads", async () => {
      const qrRoot = path.join(candidateRoot, "assets", "images", "qr");
      const files = await walkSvgFiles(qrRoot);
      const cases = files.map((file) => {
        const route = file.replace(/\.svg$/, "");
        return {
          source: `${serverOrigin}/assets/images/qr/${file.replaceAll("\\", "/")}`,
          payload: `https://lqdev.me/${route.replaceAll("\\", "/")}/`,
        };
      });
      const failures = await page.evaluate(async (cases) => {
        const failures = [];
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 320;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        for (const item of cases) {
          try {
            const image = new Image();
            image.src = item.source;
            await image.decode();
            context.fillStyle = "#fff";
            context.fillRect(0, 0, 320, 320);
            context.drawImage(image, 0, 0, 320, 320);
            const pixels = context.getImageData(0, 0, 320, 320);
            const decoded = window.jsQR(pixels.data, 320, 320, { inversionAttempts: "dontInvert" });
            if (!decoded || decoded.data !== item.payload) failures.push(item.source);
          } catch {
            failures.push(item.source);
          }
        }
        return failures;
      }, cases);
      assert(files.length > 0 && failures.length === 0, `${failures.length}/${files.length} generated QRs failed offline decode`);
    });
  }
}

async function prepareQrFixtures(out) {
  const fixtureRoot = path.join(out, "qr-fixtures");
  const dotnet = process.env.DOTNET_EXE || "dotnet";
  const generation = spawnSync(
    dotnet,
    ["fsi", "test-scripts/test-qr-styled.fsx", "--output", fixtureRoot],
    { cwd: process.cwd(), encoding: "utf8" },
  );
  if (generation.status !== 0) {
    throw new Error(`QR fixture generation failed: ${generation.stdout}\n${generation.stderr}`);
  }
  const manifest = JSON.parse(await fs.readFile(path.join(fixtureRoot, "manifest.json"), "utf8"));
  return Promise.all(manifest.fixtures.map(async (fixture) => ({
    payload: fixture.payload,
    source: `data:image/svg+xml;base64,${(await fs.readFile(path.join(fixtureRoot, fixture.file))).toString("base64")}`,
  })));
}

export async function runPostActionChecks({
  browser,
  engine,
  serverOrigin,
  candidateRoot,
  homeRoute,
  out,
  addResult,
}) {
  const detailRoutes = await Promise.all(contentPrefixes.map((prefix) => firstDetailRoute(candidateRoot, prefix)));
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    serviceWorkers: "block",
  });
  await context.route("**/*", routeBlocker(serverOrigin));
  const page = await context.newPage();
  try {
    for (const route of detailRoutes) {
      await record(addResult, engine, `shared-toolbar-${route}`, async () => {
        await page.goto(`${serverOrigin}${route}`, { waitUntil: "load" });
        const toolbar = page.locator(".post-actions-toolbar");
        assert(await toolbar.count() === 1, `Expected one toolbar at ${route}`);
        for (const selector of [
          ".copy-permalink-btn",
          ".web-share-btn",
          "details.qr-code-disclosure",
          ".respond-action-btn",
          ".continue-action-btn",
        ]) {
          assert(await toolbar.locator(selector).count() === 1, `Missing ${selector} at ${route}`);
        }
        assert(await page.locator("#respond form").count() === 1, `Missing response form at ${route}`);
        assert((await toolbar.getAttribute("data-post-url")) === `https://lqdev.me${route}`, `Canonical URL mismatch at ${route}`);
        assert(await toolbar.locator(".post-action-url-fallback").count() === 1, `Missing honest clipboard fallback at ${route}`);
        const externalSource = page.locator(".response-target a").first();
        if (await externalSource.count()) {
          assert((await externalSource.getAttribute("href")) !== `https://lqdev.me${route}`, `Original source collapsed into own permalink at ${route}`);
        }
      });
    }

    await testInteractions(page, detailRoutes[0], engine, serverOrigin, addResult);
    await testTimeline(page, engine, serverOrigin, homeRoute, addResult);

    const qrFixtures = await prepareQrFixtures(out);
    const jsQrPath = path.join(process.cwd(), "node_modules", "jsqr", "dist", "jsQR.js");
    await testQrPayloads(page, engine, serverOrigin, candidateRoot, detailRoutes, addResult, qrFixtures, jsQrPath);
  } finally {
    await context.close();
  }

  await testNoJs(browser, engine, serverOrigin, detailRoutes[0], addResult);
}
