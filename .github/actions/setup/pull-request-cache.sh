#!/usr/bin/env bash
# Adds the results that a queued pull request's own CI run uploaded to Turborepo's cache. The merge queue can't read a
# pull request's Actions cache, but it can download the run's artifacts. Nothing here can fail the job: without the
# artifact, Turborepo runs the tasks again.
set -uo pipefail

skip() {
  echo "Not using the pull request's results: $1"
  exit 0
}

# GitHub names the queue's branches gh-readonly-queue/main/pr-<number>-<sha>.
[[ "$GITHUB_REF" =~ ^refs/heads/gh-readonly-queue/.+/pr-([0-9]+)-[0-9a-f]+$ ]] || skip "$GITHUB_REF is not a merge queue branch"
number="${BASH_REMATCH[1]}"

head="$(gh api "repos/$GITHUB_REPOSITORY/pulls/$number" --jq .head.sha)" || skip "could not read pull request $number"

# Only a run from a branch of this repository. A fork can edit the workflow its pull request runs, so it could upload
# a result that says a failing check passed.
run="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?event=pull_request&status=success&head_sha=$head" \
  --jq "[.workflow_runs[] | select(.head_repository.full_name == \"$GITHUB_REPOSITORY\")][0].id // empty")" || skip "could not list its CI runs"
[ -n "$run" ] || skip "no passing CI run of pull request $number from this repository"

# Into a directory of its own, because gh refuses to write over a file that main's cache already restored.
directory="$(mktemp -d)"
gh run download "$run" --repo "$GITHUB_REPOSITORY" --name "turbo-$CACHE_NAME" --dir "$directory" || skip "run $run has no turbo-$CACHE_NAME artifact"
mkdir -p .turbo/cache
cp -R "$directory/." .turbo/cache/ || skip "could not copy the artifact"
echo "Using the results of run $run, from pull request $number"
