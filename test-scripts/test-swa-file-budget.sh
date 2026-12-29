#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
script="$repo_root/Scripts/check-site-sizes.sh"
temporary="$(mktemp -d)"
trap 'rm -rf "$temporary"' EXIT

create_files() {
    local root="$1"
    local count="$2"
    mkdir -p "$root"
    for ((i = 0; i < count; i++)); do
        : > "$root/file-$i"
    done
}

run_case() {
    local count="$1"
    local threshold="$2"
    local expected_status="$3"
    local expect_warning="$4"
    local directory="$temporary/site-$count-$threshold"
    create_files "$directory" "$count"

    local output="$temporary/output"
    local status=0
    SWA_FILE_WARNING_THRESHOLD="$threshold" \
        bash "$script" "$directory" >"$output" 2>&1 || status=$?

    if [[ "$status" -ne "$expected_status" ]]; then
        cat "$output"
        echo "Expected status $expected_status, got $status"
        exit 1
    fi

    if grep -q '::warning::' "$output"; then
        actual_warning=yes
    else
        actual_warning=no
    fi

    if [[ "$actual_warning" != "$expect_warning" ]]; then
        cat "$output"
        echo "Unexpected warning state for $count files"
        exit 1
    fi
}

run_case 11999 12000 0 no
run_case 12000 12000 0 yes
run_case 14999 12000 0 yes
run_case 15000 12000 0 yes
run_case 15001 12000 1 yes

echo "All SWA file-budget boundary tests passed"
