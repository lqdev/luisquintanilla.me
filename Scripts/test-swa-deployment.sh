#!/usr/bin/env bash
set -euo pipefail
source_dir="${1:-_public}"
destination_dir="${2:-_tmp/swa-app}"

for root in "$source_dir" "$destination_dir"; do
    if [[ ! -f "$root/index.html" ]]; then
        echo "::error::Missing generated website at $root"
        exit 1
    fi
done

if [[ -e "$destination_dir/api/data/atproto" ]]; then
    echo "::error::ATProto staging is present in the SWA payload."
    exit 1
fi

for required in \
    api/data/outbox/index.json \
    api/data/outbox/page-1.json \
    api/data/featured.json \
    api/data/followers.json; do
    if [[ ! -f "$destination_dir/$required" ]]; then
        echo "::error::Required deployment file is missing: $required"
        exit 1
    fi
done

if ! find "$destination_dir/activitypub/activities" -type f -name '*.json' -print -quit | grep -q .; then
    echo "::error::Static ActivityPub activity files are missing."
    exit 1
fi

if ! diff -qr -x atproto "$source_dir" "$destination_dir"; then
    echo "::error::Deployment files differ from generated files outside ATProto staging."
    exit 1
fi

echo "Deployment contents passed integrity checks."
