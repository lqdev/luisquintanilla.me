# Reactions

The permanent public collection at `/reactions/` records one current emoji reaction per URL. It
does not expire entries. Reactions are separate from Read Later, stars, replies, and other posts.

## Add or change a reaction

Open the [Add a Reaction issue form](https://github.com/lqdev/luisquintanilla.me/issues/new?template=add-reaction.yml),
enter a public HTTP or HTTPS URL and one emoji, then submit the issue. An optional title can be
provided; otherwise automation uses a discovered page title or the hostname. Repeating the same
emoji for a URL makes no change. A different emoji replaces the current one and moves it to the top.

Each accepted change is proposed in a pull request that only changes `Data/reactions.json`. A
reaction appears on the site after the change reaches `main` and the site deploy completes. The
issue author must be `lqdev` and the issue must have the `reaction` label. The repository must also
have a label named exactly `reaction`. CI checks that repository setting.

If the repository label is missing, an authorized reaction issue stays open and receives a comment
with recovery instructions. Create the repository label, then apply it to the existing issue. The
workflow rechecks the latest issue before processing, so the reaction does not need to be submitted
again. Only `lqdev` can initiate processing or recovery.

If an issue is open but has no content pull request, inspect its labels and workflow run first:

```powershell
gh issue view 3221 --repo lqdev/luisquintanilla.me --json state,labels,comments
gh run list --repo lqdev/luisquintanilla.me --workflow process-reaction.yml --limit 10
gh pr list --repo lqdev/luisquintanilla.me --state all --search "3221"
```

Use the actual issue number in these commands. A skipped run means its event conditions did not
match. A failed run has logs to inspect with `gh run view <RUN_ID> --repo lqdev/luisquintanilla.me
--log-failed`. Applying the `reaction` label to an open owner-authored issue starts a recovery run.
The workflow checks for existing open reaction pull requests before creating another one.

Each processing run records its route and preparation status in the Actions job summary. A changed
reaction must produce a content pull request. If preparation or pull request creation fails, the run
fails and the issue stays open with a link to the workflow run. Check the summary before retrying.
Do not submit the reaction again while an earlier run is active or a matching content pull request
is open.

Create the repository label when it is absent:

```powershell
gh label create reaction --repo lqdev/luisquintanilla.me --color "D4C5F9" --description "Add or update a reaction in the permanent reactions collection"
```

## Remove a reaction

Removal is a reviewed data edit. Delete the matching object from `Data/reactions.json`, preserving
the other entries and the file's two-space JSON formatting, then open a pull request. Do not edit
the generated `_public/reactions/` files. The source record and public issue remain in GitHub
history after removal.

## Data format

The source file is a JSON array sorted newest first. `dateAdded` is the UTC instant when the issue
was created. The generated page groups rows by local calendar date in the site's Eastern time zone.
The canonical page and its JSON-LD collection remain unfiltered; emoji filters only change the
visible HTML rows in the browser. Emoji input is checked against the pinned Unicode 18.0 fully
qualified sequence set in `Scripts/emoji-test.txt`.

## Subscribe to reactions

Subscribe to the [Reactions RSS feed](https://lqdev.me/reactions/index.rss) to follow the things I
react to around the web. Each item starts with the emoji and links to the original resource.

There is one current reaction per URL. Changing its emoji or title updates the existing RSS item
and keeps its identifier. Some RSS readers may skip edits to items they have already seen.

## Machine-readable representations

| Representation | URL |
| --- | --- |
| HTML and Microformats2 | `/reactions/` |
| RSS 2.0 | `/reactions/index.rss` |
| JSON-LD | `/reactions/index.jsonld` |

Reactions use the [IndieWeb reacji convention](https://indieweb.org/reacji), where the emoji is a
reply to the original resource. Each timestamp links to a stable reaction permalink. Publishing a
reaction does not send a Webmention or federate it.

## Rollout checks

Before enabling the workflow, verify the `reaction` label, issue form fields, production workflow
`workflow_dispatch` trigger, and repository Actions permissions. A manually merged PR needs a
deployment check: confirm whether a production run exists for the merge SHA before dispatching the
publish workflow. The public URLs to verify are `/reactions/`, `/reactions/index.jsonld`, and
`/reactions/index.rss`.
