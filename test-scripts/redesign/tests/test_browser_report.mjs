import assert from "node:assert/strict";
import test from "node:test";

import { summarizeBrowserResults } from "../browser-report.mjs";

const pass = (site, overrides = {}) => ({
  site,
  engine: "chromium",
  viewport: "390x844",
  route: "/text/",
  check: "text-only",
  status: "PASS",
  ...overrides,
});

test("candidate pass closes a baseline-only failure", () => {
  const summary = summarizeBrowserResults([
    pass("baseline", { status: "FAIL", error: "404" }),
    pass("candidate"),
  ]);

  assert.equal(summary.status, "PASS");
  assert.equal(summary.fixed_in_candidate.length, 1);
  assert.deepEqual(summary.site_counts.candidate, {
    PASS: 1,
    FAIL: 0,
    "NOT RUN": 0,
  });
  assert.equal(summary.blocking_results.length, 0);
});

test("candidate failure remains blocking", () => {
  const summary = summarizeBrowserResults([
    pass("baseline", { status: "FAIL", error: "404" }),
    pass("candidate", { status: "FAIL", error: "404" }),
  ]);

  assert.equal(summary.status, "FAIL");
  assert.equal(summary.pre_existing_failures.length, 1);
  assert.equal(summary.blocking_results.length, 1);
});

test("unavailable engine remains blocking", () => {
  const summary = summarizeBrowserResults([
    {
      engine: "webkit",
      check: "launch",
      status: "NOT RUN",
      error: "missing browser",
    },
    pass("candidate"),
  ]);

  assert.equal(summary.status, "FAIL");
  assert.equal(summary.counts["NOT RUN"], 1);
});
