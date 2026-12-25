export function summarizeBrowserResults(results, knownBaselineDefects = []) {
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

  const isKnownDefect = (result) => {
    const requests = result.failed_requests ?? [];
    if (
      !result.error?.startsWith("Error: Failed local requests: ") ||
      requests.length === 0
    ) {
      return false;
    }
    return requests.every((request) =>
      knownBaselineDefects.some((defect) => {
        if (
          result.route !== defect.route ||
          request.status !== defect.status
        ) {
          return false;
        }
        try {
          return new URL(request.url).pathname === defect.request_path;
        } catch {
          return false;
        }
      }),
    );
  };

  const baselineFailures = results.filter(
    (result) => result.site === "baseline" && result.status === "FAIL",
  );
  const baselineByFailure = new Map();
  for (const result of baselineFailures) {
    const signature = normalizedFailure(result);
    const matches = baselineByFailure.get(signature) ?? [];
    matches.push(result);
    baselineByFailure.set(signature, matches);
  }

  const candidateFailures = results.filter(
    (result) => result.site === "candidate" && result.status === "FAIL",
  );
  const knownFailurePairs = [];
  for (const candidate of candidateFailures) {
    const signature = normalizedFailure(candidate);
    const baseline = (baselineByFailure.get(signature) ?? []).find(
      (result) => isKnownDefect(result) && isKnownDefect(candidate),
    );
    if (baseline) knownFailurePairs.push({ baseline, candidate, signature });
  }

  const knownCandidateFailures = new Set(
    knownFailurePairs.map((pair) => pair.candidate),
  );
  const candidatePasses = new Set(
    results
      .filter(
        (result) => result.site === "candidate" && result.status === "PASS",
      )
      .map(
        (result) =>
          `${result.engine}|${result.viewport}|${result.route}|${result.check}`,
      ),
  );
  const fixedInCandidate = baselineFailures
    .filter((result) =>
      candidatePasses.has(
        `${result.engine}|${result.viewport}|${result.route}|${result.check}`,
      ),
    )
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
  const preExistingFailures = knownFailurePairs.flatMap(
    ({ baseline, candidate, signature }) => [
      {
        ...baseline,
        comparison: "same known baseline and candidate failure",
        pair_id: signature,
      },
      {
        ...candidate,
        comparison: "same known baseline and candidate failure",
        pair_id: signature,
      },
    ],
  );

  return {
    status:
      blockingResults.length ||
      !results.some((result) => result.site === "candidate")
        ? "FAIL"
        : "PASS",
    counts,
    site_counts: {
      baseline: byStatus(results.filter((result) => result.site === "baseline")),
      candidate: byStatus(results.filter((result) => result.site === "candidate")),
    },
    blocking_results: blockingResults,
    new_failures: blockingResults.filter(
      (result) =>
        result.status === "FAIL" && !knownCandidateFailures.has(result),
    ),
    fixed_in_candidate: fixedInCandidate,
    pre_existing_failures: preExistingFailures,
    known_baseline_defects: knownBaselineDefects,
  };
}
