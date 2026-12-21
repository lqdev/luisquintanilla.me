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

const responsiveDetailPrefixes = [
  "posts",
  "notes",
  "responses",
  "bookmarks",
  "reviews",
  "media",
  "resources/presentations",
  "collections/albums",
  "marketplace",
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function actionControlRects(toolbar) {
  return toolbar.locator(".post-action-controls > *").evaluateAll((nodes) =>
    nodes.map((node) => {
      const control = node.matches("details.qr-code-disclosure")
        ? node.querySelector(":scope > summary")
        : node;
      const rect = control.getBoundingClientRect();
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width };
    }),
  );
}

function assertSingleActionRow(rects, context) {
  assert(rects.length === 4, `Expected four action controls: ${context}`);
  const sharedTop = Math.max(...rects.map((rect) => rect.y));
  const sharedBottom = Math.min(...rects.map((rect) => rect.bottom));
  assert(
    sharedTop < sharedBottom,
    `Action controls wrapped despite sufficient desktop width: ${JSON.stringify({ context, rects })}`,
  );
}

async function readDetailLayout(page) {
  return page.locator(".content-detail").evaluate((detail) => {
    const rect = (element) => {
      if (!element) return null;
      const { left, right, width } = element.getBoundingClientRect();
      return { left, right, width };
    };
    const column = document.querySelector(".main-content > .content-wrapper");
    const shell = document.querySelector(".content-detail-shell");
    const body = detail.querySelector(".content-detail__body");
    const actions = detail.querySelector(".content-actions-toolbar .post-action-controls");
    const bodyRect = body?.getBoundingClientRect();
    const bodyStyle = body && getComputedStyle(body);
    return {
      viewportWidth: document.documentElement.clientWidth,
      pageWidth: document.documentElement.scrollWidth,
      column: rect(column),
      shell: rect(shell),
      detail: rect(detail),
      body: bodyRect && bodyStyle
        ? {
            ...rect(body),
            contentLeft: bodyRect.left +
              Number.parseFloat(bodyStyle.paddingLeft) +
              Number.parseFloat(bodyStyle.borderLeftWidth),
            marginLeft: Number.parseFloat(bodyStyle.marginLeft),
          }
        : null,
      bodyMaxWidth: body && getComputedStyle(body).maxWidth,
      actions: rect(actions),
      presentation: detail.classList.contains("content-detail--presentation"),
      mediaBody: body?.classList.contains("content-prose--media") ||
        detail.classList.contains("content-detail--album"),
    };
  });
}

function assertDetailLayout(layout, expectedColumn, route, width) {
  const context = `${route} at ${width}px: ${JSON.stringify(layout)}`;
  assert(layout.pageWidth <= layout.viewportWidth + 2, `Detail page overflows: ${context}`);
  assert(layout.column && layout.shell && layout.detail && layout.body && layout.actions,
    `Detail layout is missing a measured region: ${context}`);
  assert(
    Math.abs(layout.column.left - expectedColumn.left) <= 1 &&
      Math.abs(layout.column.right - expectedColumn.right) <= 1,
    `Detail wrapper does not match the main/feed content column: ${context}`,
  );
  assert(
    Math.abs(layout.shell.left - layout.column.left) <= 1 &&
      Math.abs(layout.shell.right - layout.column.right) <= 1 &&
      Math.abs(layout.detail.left - layout.shell.left) <= 1 &&
      Math.abs(layout.detail.right - layout.shell.right) <= 1,
    `Detail shell does not fill the shared content column: ${context}`,
  );
  assert(Math.abs(layout.body.marginLeft) <= 1, `Detail body is centered instead of left-aligned: ${context}`);
  if (!layout.presentation) {
    assert(
      Math.abs(layout.body.left - layout.detail.left) <= 1,
      `Detail body is not aligned to the shell edge: ${context}`,
    );
  }
  assert(
    Math.abs(layout.actions.left - layout.body.contentLeft) <= 1,
    `Detail actions are not aligned to the text edge: ${context}`,
  );
  if (route.startsWith("/posts/") && width >= 1024) {
    assert(
      layout.body.width >= 700 && layout.body.width < layout.detail.width - 1 &&
        layout.bodyMaxWidth !== "none",
      `Post prose lost its bounded desktop reading measure: ${context}`,
    );
  }
  if (layout.mediaBody) {
    assert(
      layout.body.width >= layout.detail.width - 2,
      `Media body does not fill the shared detail shell: ${context}`,
    );
  }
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

async function record(addResult, engine, check, operation) {
  try {
    await operation();
    addResult({ engine, check, site: "candidate", viewport: "interaction", status: "PASS" });
  } catch (error) {
    addResult({
      engine,
      check,
      site: "candidate",
      viewport: "interaction",
      status: "FAIL",
      error: String(error),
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
    const button = toolbar.locator(".copy-permalink-btn");
    await button.scrollIntoViewIfNeeded();
    const before = await button.boundingBox();
    await button.click();
    await page.waitForFunction(() => window.__actionCalls?.copy === 1);
    const calls = await page.evaluate(() => window.__actionCalls);
    assert(calls.copy === 1 && calls.copied === canonical, `Copy count/URL mismatch: ${JSON.stringify(calls)}`);
    const after = await button.boundingBox();
    const status = toolbar.locator(".post-action-status");
    assert((await status.innerText()) === "Link copied to clipboard.", "Copy status was not announced");
    assert(await status.evaluate((node) => getComputedStyle(node).position === "absolute"), "Live status takes up visible layout space");
    assert(
      before && after &&
        Math.abs(before.x - after.x) <= 1 &&
        Math.abs(before.y - after.y) <= 1 &&
        Math.abs(before.width - after.width) <= 1 &&
        Math.abs(before.height - after.height) <= 1,
      `Copy feedback shifted or resized its action: ${JSON.stringify({ before, after })}`,
    );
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
    assert(await toolbar.locator(".continue-action-btn").count() === 0, "Detail toolbar kept redundant View/Continue navigation");
    const labels = await toolbar.locator(".post-action-controls > *").evaluateAll((nodes) =>
      nodes.map((node) => node.querySelector(".button-label")?.textContent.trim() || ""),
    );
    assert(
      JSON.stringify(labels) === JSON.stringify(["Copy link", "Share", "Respond", "QR Code"]),
      `Detail action order changed: ${JSON.stringify(labels)}`,
    );
  });

  await record(addResult, engine, "qr-enhancement-and-layout-stability", async () => {
    const summary = toolbar.locator("details.qr-code-disclosure > summary");
    await summary.click();
    const toggle = toolbar.locator("button.qr-code-toggle");
    const panel = toolbar.locator(".post-action-panel-row");
    assert(await toggle.count() === 1, "QR disclosure was not enhanced to a button");
    assert(await toggle.getAttribute("aria-expanded") === "true", "QR button did not open its panel");
    assert(await panel.isVisible(), "Enhanced QR panel is not visible");
    assert(await toggle.getAttribute("aria-controls") === await panel.getAttribute("id"), "QR control/panel relationship is invalid");

    await page.mouse.move(0, 0);
    await page.waitForTimeout(250);
    const before = await toolbar.locator(".post-action-controls .permalink-action-btn").evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }),
    );
    await toggle.click();
    assert(await toggle.getAttribute("aria-expanded") === "false", "QR button did not close its panel");
    assert(await panel.evaluate((node) => node.hidden), "Closed QR panel remains in layout");
    await page.mouse.move(0, 0);
    await page.waitForTimeout(250);
    const after = await toolbar.locator(".post-action-controls .permalink-action-btn").evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }),
    );
    assert(
      before.length === after.length &&
        before.every((rect, index) =>
          Math.abs(rect.x - after[index].x) <= 1 &&
          Math.abs(rect.y - after[index].y) <= 1 &&
          Math.abs(rect.width - after[index].width) <= 1 &&
          Math.abs(rect.height - after[index].height) <= 1),
      "Opening or closing QR moved/resized an action control",
    );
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
    const initial = page.locator("#timelineItems .content-card .post-actions-toolbar");
    assert(await initial.count() > 0, "Initial timeline has no shared toolbar");
    assertSingleActionRow(await actionControlRects(initial.first()), "desktop feed card");
    assert(await initial.first().locator(".continue-action-btn").count() === 0, "Continue remained in the action toolbar");
    const bodyContinuation = page.locator("#timelineItems .content-card .browse-continuation").first();
    if (await bodyContinuation.count()) {
      assert(await bodyContinuation.locator("xpath=ancestor::article").count() === 1, "Continue escaped its card body");
      assert(await bodyContinuation.locator("xpath=ancestor::div[contains(@class, 'post-actions-toolbar')]").count() === 0, "Continue is nested in the action toolbar");
    }
    assert((await initial.first().locator(".respond-action-btn").getAttribute("href"))?.endsWith("#respond"), "Feed Respond does not point to detail form");
  });

  await record(addResult, engine, "dynamic-timeline-delegation", async () => {
    await setClipboardAndShare(page);
    const before = await page.locator("#timelineItems .content-card").count();
    await page.locator("#loadMoreBtn").click();
    await page.waitForFunction(
      (count) => document.querySelectorAll("#timelineItems .content-card").length > count,
      before,
    );
    const dynamic = page.locator("#timelineItems .content-card .post-actions-toolbar").last();
    await dynamic.waitFor();
    assert(await dynamic.locator(".copy-permalink-btn").count() === 1, "Dynamic toolbar shape changed");
    const dynamicCopy = dynamic.locator(".copy-permalink-btn");
    await dynamicCopy.scrollIntoViewIfNeeded();

    await dynamicCopy.click();
    const calls = await page.evaluate(() => window.__actionCalls);
    assert(calls.copy === 1, `Delegated dynamic copy count was ${calls.copy}`);
    for (const selector of [
      ".copy-permalink-btn",
      ".web-share-btn",
      "details.qr-code-disclosure",
      ".respond-action-btn",
    ]) {
      assert(await dynamic.locator(selector).count() === 1, `Dynamic toolbar missing ${selector}`);
    }
    assert(await dynamic.locator(".continue-action-btn").count() === 0, "Dynamic toolbar contains Continue");
  });
}

async function testResponsiveActionLayout(
  browser,
  engine,
  serverOrigin,
  homeRoute,
  detailRoute,
  detailRoutesByPrefix,
  addResult,
) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  await context.route("**/*", routeBlocker(serverOrigin));
  const page = await context.newPage();
  try {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      let feedColumn = null;
      await record(addResult, engine, `responsive-content-edge-${width}px`, async () => {
        await page.goto(`${serverOrigin}${homeRoute}`, { waitUntil: "load" });
        const feedLayout = await page.locator("#timelineItems .content-card").first().evaluate((card) => {
          const cardRect = card.getBoundingClientRect();
          const columnRect = card.closest(".content-wrapper").getBoundingClientRect();
          const body = card.querySelector(":scope > .card-body");
          const bodyRect = body.getBoundingClientRect();
          const contentLeft = bodyRect.left + Number.parseFloat(getComputedStyle(body).paddingLeft);
          const controls = card.querySelector(".post-action-controls");
          const controlRect = controls.getBoundingClientRect();
          const image = card.querySelector(".browse-preview-image-block > .browse-preview-image");
          const imageRect = image?.getBoundingClientRect();
          return {
            viewportWidth: document.documentElement.clientWidth,
            pageWidth: document.documentElement.scrollWidth,
            column: { left: columnRect.left, right: columnRect.right },
            inset: contentLeft - cardRect.left,
            contentLeft,
            actionsX: controlRect.left,
            preview: imageRect
              ? {
                  left: imageRect.left,
                  right: imageRect.right,
                  maxWidth: getComputedStyle(image).maxWidth,
                  contentLeft,
                  contentRight: bodyRect.right - Number.parseFloat(getComputedStyle(body).paddingRight),
                }
              : null,
          };
        });
        feedColumn = feedLayout.column;
        assert(
          feedLayout.pageWidth <= feedLayout.viewportWidth + 2,
          `Feed card overflows at ${width}px: ${JSON.stringify(feedLayout)}`,
        );
        assert(
          Math.abs(feedLayout.actionsX - feedLayout.contentLeft) <= 1,
          `Feed action bar is not aligned to the card content edge at ${width}px: ${JSON.stringify(feedLayout)}`,
        );
        if (feedLayout.preview) {
          assert(
            Math.abs(feedLayout.preview.left - feedLayout.preview.contentLeft) <= 1 &&
              feedLayout.preview.right <= feedLayout.preview.contentRight + 1 &&
              feedLayout.preview.maxWidth === "100%",
            `Feed preview is not aligned and contained at ${width}px: ${JSON.stringify(feedLayout.preview)}`,
          );
        }

        await page.goto(`${serverOrigin}${detailRoute}`, { waitUntil: "load" });
        const postLayout = await page.locator(".individual-post.content-detail--post").evaluate((article) => {
          const articleRect = article.getBoundingClientRect();
          const columnRect = article.closest(".content-wrapper").getBoundingClientRect();
          const style = getComputedStyle(article);
          const bodyElement = article.querySelector(".content-prose--post");
          const bodyRect = bodyElement.getBoundingClientRect();
          const controls = article.querySelector(".post-action-controls").getBoundingClientRect();
          const media = [...bodyElement.querySelectorAll("img, video, iframe, embed, object")].map((node) => {
            const rect = node.getBoundingClientRect();
            const mediaStyle = getComputedStyle(node);
            return { left: rect.left, right: rect.right, maxWidth: mediaStyle.maxWidth, marginLeft: mediaStyle.marginLeft };
          });
          return {
            viewportWidth: document.documentElement.clientWidth,
            pageWidth: document.documentElement.scrollWidth,
            column: { left: columnRect.left, right: columnRect.right },
            inset: bodyRect.left - articleRect.left,
            expectedInset: Number.parseFloat(style.paddingLeft),
            bodyWidth: bodyRect.width,
            bodyLeft: bodyRect.left,
            bodyRight: bodyRect.right,
            actionsX: controls.left,
            media,
          };
        });
        assert(
          postLayout.pageWidth <= postLayout.viewportWidth + 2,
          `Post detail overflows at ${width}px: ${JSON.stringify(postLayout)}`,
        );
        assert(
          Math.abs(postLayout.inset - postLayout.expectedInset) <= 1 &&
            Math.abs(postLayout.actionsX - postLayout.bodyLeft) <= 1,
          `Post content/actions are not aligned at ${width}px: ${JSON.stringify(postLayout)}`,
        );
        assert(
          Math.abs(feedLayout.column.left - postLayout.column.left) <= 1 &&
            Math.abs(feedLayout.column.right - postLayout.column.right) <= 1,
          `Feed and post outer columns differ at ${width}px: ${JSON.stringify({ feedLayout, postLayout })}`,
        );
        assert(
          postLayout.media.every((media) =>
            media.left >= postLayout.bodyLeft - 1 &&
            media.right <= postLayout.bodyRight + 1 &&
            media.maxWidth === "100%" &&
            media.marginLeft === "0px",
          ),
          `Post media escapes its readable measure at ${width}px: ${JSON.stringify(postLayout.media)}`,
        );
        if (width >= 768) {
          assertSingleActionRow(await actionControlRects(page.locator(".post-actions-toolbar")), `post detail ${width}px`);
        } else {
          const controls = page.locator(".post-action-controls").first();
          const controlBox = await controls.boundingBox();
          assert(controlBox, `Mobile post action bar is not measurable at ${width}px`);
          const buttonBoxes = await controls.locator(":scope > *").evaluateAll((nodes) =>
            nodes.map((node) => {
              const rect = node.getBoundingClientRect();
              return { left: rect.left, right: rect.right };
            }),
          );
          assert(
            buttonBoxes.every((button) => button.left >= controlBox.x - 1 && button.right <= controlBox.x + controlBox.width + 1),
            `Mobile post action wraps outside its content edge at ${width}px: ${JSON.stringify(buttonBoxes)}`,
          );
        }
      });

      if (feedColumn && [390, 768, 1440].includes(width)) {
        for (const prefix of responsiveDetailPrefixes) {
          const route = detailRoutesByPrefix[prefix];
          await record(addResult, engine, `detail-shell-${prefix.replaceAll("/", "-")}-${width}px`, async () => {
            await page.goto(`${serverOrigin}${route}`, { waitUntil: "load" });
            const layout = await readDetailLayout(page);
            assertDetailLayout(layout, feedColumn, route, width);
          });
        }
      }
    }
  } finally {
    await context.close();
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
  const detailRoutesByPrefix = Object.fromEntries(
    contentPrefixes.map((prefix, index) => [prefix, detailRoutes[index]]),
  );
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
        ]) {
          assert(await toolbar.locator(selector).count() === 1, `Missing ${selector} at ${route}`);
        }
        assert(await toolbar.locator(".continue-action-btn").count() === 0, `Detail route kept View/Continue at ${route}`);
        const labels = await toolbar.locator(".post-action-controls > *").evaluateAll((nodes) =>
          nodes.map((node) => node.querySelector(".button-label")?.textContent.trim() || ""),
        );
        assert(
          JSON.stringify(labels) === JSON.stringify(["Copy link", "Share", "Respond", "QR Code"]),
          `Detail action order changed at ${route}: ${JSON.stringify(labels)}`,
        );
        assertSingleActionRow(await actionControlRects(toolbar), `detail toolbar ${route}`);
        if (route === detailRoutes[0]) {
          const layout = await page.locator(".individual-post.content-detail--post").evaluate((article) => {
            const bodyElement = article.querySelector(".content-prose--post");
            const body = bodyElement.getBoundingClientRect();
            const articleRect = article.getBoundingClientRect();
            const controls = article.querySelector(".post-action-controls").getBoundingClientRect();
            const media = [...bodyElement.querySelectorAll("img, video, iframe, embed, object")].map((node) => {
              const rect = node.getBoundingClientRect();
              const style = getComputedStyle(node);
              return { left: rect.left, right: rect.right, maxWidth: style.maxWidth, marginLeft: style.marginLeft };
            });
            return {
              articleX: articleRect.x,
              articlePaddingLeft: Number.parseFloat(getComputedStyle(article).paddingLeft),
              bodyX: body.x,
              bodyWidth: body.width,
              bodyRight: body.right,
              actionsX: controls.x,
              media,
            };
          });
          assert(layout.bodyWidth >= 700, `Desktop post body stayed narrow: ${JSON.stringify(layout)}`);
          assert(
            Math.abs(layout.bodyX - (layout.articleX + layout.articlePaddingLeft)) <= 1,
            `Desktop post body is not aligned to the article reading edge: ${JSON.stringify(layout)}`,
          );
          assert(
            Math.abs(layout.actionsX - layout.bodyX) <= 1,
            `Desktop post actions do not align with the reading edge: ${JSON.stringify(layout)}`,
          );
          assert(
            layout.media.every((media) =>
              media.left >= layout.bodyX - 1 &&
              media.right <= layout.bodyRight + 1 &&
              media.maxWidth === "100%" &&
              media.marginLeft === "0px",
            ),
            `Post media is not contained and left-aligned to the reading measure: ${JSON.stringify(layout.media)}`,
          );
        }
        assert(await page.locator("#respond form").count() === 1, `Missing response form at ${route}`);
        assert(
          (await toolbar.getAttribute("data-post-url")) === `https://lqdev.me${route}`,
          `Canonical URL mismatch at ${route}`,
        );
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
  await testResponsiveActionLayout(
    browser,
    engine,
    serverOrigin,
    homeRoute,
    detailRoutes[0],
    detailRoutesByPrefix,
    addResult,
  );
}
