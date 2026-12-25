import assert from "node:assert/strict";
import test from "node:test";

import { summarizeBrowserResults } from "../browser-report.mjs";

const knownDefects = [
  {
    route: "/text/",
    request_path: "/text/assets/text-only.css",
    status: 404,
    tracking_issue: "https://github.com/lqdev/luisquintanilla.me/issues/3068",
  },
];

const pass = (site, overrides = {}) => ({
  site,
  engine: "chromium",
  viewport: "390x844",
  route: "/text/",
  check: "text-only",
  status: "PASS",
  ...overrides,
});

const stylesheetFailure = (site, port = 1234) =>
  pass(site, {
    status: "FAIL",
    error: `Error: Failed local requests: [[404,"http://127.0.0.1:${port}/text/assets/text-only.css"]]`,
    failed_requests: [
      {
        status: 404,
        url: `http://127.0.0.1:${port}/text/assets/text-only.css`,
      },
    ],
  });

test("matching allowlisted baseline and candidate failures remain visible but non-blocking", () => {
  const summary = summarizeBrowserResults(
    [stylesheetFailure("baseline", 1111), stylesheetFailure("candidate", 2222)],
    knownDefects,
  );

  assert.equal(summary.status, "PASS");
  assert.equal(summary.pre_existing_failures.length, 2);
  assert.equal(summary.counts.FAIL, 2);
  assert.equal(summary.blocking_results.length, 0);
  assert.equal(summary.new_failures.length, 0);
});

test("a candidate-only allowlisted failure remains blocking", () => {
  const summary = summarizeBrowserResults(
    [pass("baseline"), stylesheetFailure("candidate")],
    knownDefects,
  );

  assert.equal(summary.status, "FAIL");
  assert.equal(summary.new_failures.length, 1);
});

test("an unlisted failure remains blocking even when it matches the baseline", () => {
  const failure = (site, port) =>
    pass(site, {
      status: "FAIL",
      error: `Error: Failed local requests: [[404,"http://127.0.0.1:${port}/text/other.css"]]`,
      failed_requests: [
        { status: 404, url: `http://127.0.0.1:${port}/text/other.css` },
      ],
    });
  const summary = summarizeBrowserResults(
    [failure("baseline", 1111), failure("candidate", 2222)],
    knownDefects,
  );

  assert.equal(summary.status, "FAIL");
  assert.equal(summary.pre_existing_failures.length, 0);
  assert.equal(summary.new_failures.length, 1);
});

test("an allowlisted request does not classify an unrelated page error as pre-existing", () => {
  const failure = (site, port) => ({
    ...stylesheetFailure(site, port),
    error: "Page errors: unexpected crash",
  });
  const summary = summarizeBrowserResults(
    [failure("baseline", 1111), failure("candidate", 2222)],
    knownDefects,
  );

  assert.equal(summary.status, "FAIL");
  assert.equal(summary.pre_existing_failures.length, 0);
  assert.equal(summary.new_failures.length, 1);
});

test("every failed request must be allowlisted before a failure is classified", () => {
  const failure = (site, port) => ({
    ...stylesheetFailure(site, port),
    error:
      `Error: Failed local requests: [[404,"http://127.0.0.1:${port}/text/assets/text-only.css"],` +
      `[500,"http://127.0.0.1:${port}/assets/app.js"]]`,
    failed_requests: [
      {
        status: 404,
        url: `http://127.0.0.1:${port}/text/assets/text-only.css`,
      },
      {
        status: 500,
        url: `http://127.0.0.1:${port}/assets/app.js`,
      },
    ],
  });
  const summary = summarizeBrowserResults(
    [failure("baseline", 1111), failure("candidate", 2222)],
    knownDefects,
  );

  assert.equal(summary.status, "FAIL");
  assert.equal(summary.pre_existing_failures.length, 0);
  assert.equal(summary.new_failures.length, 1);
});

test("a candidate pass closes a baseline-only failure", () => {
  const summary = summarizeBrowserResults(
    [stylesheetFailure("baseline"), pass("candidate")],
    knownDefects,
  );

  assert.equal(summary.status, "PASS");
  assert.equal(summary.fixed_in_candidate.length, 1);
});

test("an unavailable engine remains blocking", () => {
  const summary = summarizeBrowserResults([
    pass("candidate"),
    { site: "baseline", engine: "webkit", check: "launch", status: "NOT RUN" },
  ]);

  assert.equal(summary.status, "FAIL");
  assert.equal(summary.counts["NOT RUN"], 1);
});
