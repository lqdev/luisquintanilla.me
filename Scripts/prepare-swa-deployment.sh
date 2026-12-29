#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$repo_root"

source_dir="_public"
destination_dir="_tmp/swa-app"
mkdir -p "$destination_dir"

if [[ ! -f "$source_dir/index.html" ]]; then
    echo "::error::Generated homepage is missing. Generate the site first."
    exit 1
fi

destination_path="$(cd "$destination_dir" && pwd -P)"
expected_path="$(cd _tmp && pwd -P)/swa-app"
if [[ "$destination_path" != "$expected_path" ]]; then
    echo "::error::Refusing an unexpected deployment destination."
    exit 1
fi

if find "$source_dir" -type l -print -quit | grep -q .; then
    echo "::error::Symlinks are not allowed in the generated site."
    exit 1
fi

find "$destination_dir" -mindepth 1 -delete
tar -C "$source_dir" --exclude='./api/data/atproto' -cf - . |
    tar -C "$destination_dir" -xf -

if [[ ! -f "$destination_dir/index.html" || -e "$destination_dir/api/data/atproto" ]]; then
    echo "::error::Prepared SWA application failed validation."
    exit 1
fi

generated_count=$(find "$source_dir" -type f | wc -l)
deployment_count=$(find "$destination_dir" -type f | wc -l)
printf 'Generated files: %s\nDeployment files: %s\nExcluded files: %s\n' \
    "$generated_count" "$deployment_count" "$((generated_count - deployment_count))"
