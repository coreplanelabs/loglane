#!/usr/bin/env bash
# Main receives the commit that passed the merge queue. Reuse that run's result when its coverage artifact is available.
# Every miss leaves the outputs empty, so the job runs its usual setup and checks.
set -uo pipefail

skip() {
  echo "Not reusing the merge queue's results: $1"
  exit 0
}

[[ "${GITHUB_EVENT_NAME:-}" == "push" && "${GITHUB_REF:-}" == "refs/heads/main" ]] || skip "the event is not a push to main"

run="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?event=merge_group&status=success&head_sha=$GITHUB_SHA" \
  --jq "[.workflow_runs[] | select(.head_repository.full_name == env.GITHUB_REPOSITORY)][0].id // empty")" || skip "could not list merge queue runs"
[ -n "$run" ] || skip "no passing merge queue run for $GITHUB_SHA"

directory="$(mktemp -d)"
gh run download "$run" --repo "$GITHUB_REPOSITORY" --name merge-group-test-result --dir "$directory" || skip "run $run has no test result artifact"
[ -s "$directory/coverage-badge.json" ] || skip "run $run has no coverage badge"
badge="$(cat "$directory/coverage-badge.json")" || skip "could not read the coverage badge"
[ -n "$badge" ] || skip "the coverage badge is empty"
[[ "$badge" != *$'
'* ]] || skip "the coverage badge is not one line"

{
  echo "run=$run"
  printf 'badge=%s
' "$badge"
} >> "$GITHUB_OUTPUT"
echo "Reusing the checks and coverage of merge queue run $run"
