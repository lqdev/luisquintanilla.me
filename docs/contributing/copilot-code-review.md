# Copilot code review

The repository's selective review workflow requests Copilot only when a pull request changes code or build configuration. Content-only changes skip automatic review so notes, media, reactions, bookmarks, read-later entries, follows, playlists, reviews, and articles do not consume reviews.

The workflow checks changed paths and file extensions. A PR with both content and code gets one review. Branch names and PR authors are not enough to classify a change because a content PR can also contain code.

The workflow tests live in `.github/scripts/copilot-review-policy.test.js`. Add or update a test whenever the code path policy changes. The review workflow uses `pull_request_target`, checks out only the trusted base commit, and never runs code from the PR branch.

To request a review manually, add Copilot in the PR's Reviewers menu. Automatic reviews can also be enabled in personal Copilot settings. That personal setting applies to PRs you create across repositories and can bypass this repository's content policy, so leave it disabled if you want the policy to prevent content reviews.

If the workflow reports HTTP 403, verify that its token can request Copilot code review. If the built-in Actions token is ineligible, configure the restricted `COPILOT_REVIEW_TOKEN` repository secret using a fine-grained token with pull request write permission. For HTTP 422, read the API's `failure_reason` and check Copilot eligibility and remaining quota. The workflow does not retry failed requests.

GitHub's **Automatically delete head branches** repository setting deletes eligible PR branches after merge. It applies to all PRs, including code PRs. Protected branches and repository rules may prevent deletion. The setting does not clean up old branches or local branches.
