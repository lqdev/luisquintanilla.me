export function summarizeBrowserResults(results) {
  const byStatus = (items) =>
    Object.fromEntries(
      ["PASS", "FAIL", "NOT RUN"].map((status) => [
        status,
        items.filter((result) => result.status === status).length,
      ]),
    );

  const normalizedFailure = (result) =>
    `${result.engine}|${result.viewport}|${result.route}|${(result.error ?? "")
      .replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:<port>")}`;

  const baselineFailures = results.filter(
    (result) => result.site === "baseline" && result.status === "FAIL",
  );
  const baselineFailureSignatures = new Set(
    baselineFailures.map(normalizedFailure),
  );
  const candidateFailures = results.filter(
    (result) => result.site === "candidate" && result.status === "FAIL",
  );
  const repeatedBaselineFailures = candidateFailures.filter((result) =>
    baselineFailureSignatures.has(normalizedFailure(result)),
  );

  const resultKey = (result) =>
    `${result.engine}|${result.viewport}|${result.route}|${result.check}`;
  const candidatePasses = new Set(
    results
      .filter(
        (result) => result.site === "candidate" && result.status === "PASS",
      )
      .map(resultKey),
  );
  const fixedInCandidate = baselineFailures
    .filter((result) => candidatePasses.has(resultKey(result)))
    .map((result) => ({
      ...result,
      comparison: "baseline failure is absent from candidate",
    }));

  const counts = byStatus(results);
  const blockingResults = results.filter(
    (result) =>
      result.status === "NOT RUN" ||
      (result.site === "candidate" && result.status === "FAIL"),
  );

  return {
    status:
      blockingResults.length || !results.some((result) => result.site === "candidate")
        ? "FAIL"
        : "PASS",
    counts,
    site_counts: {
      baseline: byStatus(results.filter((result) => result.site === "baseline")),
      candidate: byStatus(results.filter((result) => result.site === "candidate")),
    },
    blocking_results: blockingResults,
    fixed_in_candidate: fixedInCandidate,
    pre_existing_failures: repeatedBaselineFailures.map((result) => ({
      ...result,
      comparison: "same baseline and candidate failure",
    })),
  };
}
