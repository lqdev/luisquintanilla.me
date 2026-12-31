# Reactions

The permanent public collection at `/reactions/` records one current emoji reaction per URL. It
does not expire entries. Reactions are separate from Read Later, stars, replies, and other posts.

## Add or change a reaction

Open the [Add a Reaction issue form](https://github.com/lqdev/luisquintanilla.me/issues/new?template=add-reaction.yml),
enter a public HTTP or HTTPS URL and one emoji, then submit the issue. An optional title can be
provided; otherwise automation uses a discovered page title or the hostname. Repeating the same
emoji for a URL makes no change. A different emoji replaces the current one and moves it to the top.

Each accepted change is proposed in a pull request that only changes `Data/reactions.json`. A
reaction appears on the site after the change reaches `main` and the site deploy completes. When
an issue is opened, its author must be `lqdev` and it must have the `reaction` label. Provision the
`reaction` repository label before enabling the issue form and workflow.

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

## Rollout checks

Before enabling the workflow, verify the `reaction` label, issue form fields, production workflow
`workflow_dispatch` trigger, and repository Actions permissions. A manually merged PR needs a
deployment check: confirm whether a production run exists for the merge SHA before dispatching the
publish workflow. The public URLs to verify are `/reactions/` and `/reactions/index.jsonld`.
