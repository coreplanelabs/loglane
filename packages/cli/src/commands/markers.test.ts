import { expect, test } from "bun:test";
import { ciContext, repositoryUrl, withCiDefaults } from "./markers";

test("GitHub Actions fills the run link, commit, ref, repository and actor", () => {
  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_REPOSITORY: "acme/api",
    GITHUB_RUN_ID: "42",
    GITHUB_SHA: "abc123",
    GITHUB_REF_NAME: "main",
    GITHUB_ACTOR: "octocat",
    GITHUB_WORKFLOW: "Deploy",
  };
  expect(ciContext(env)).toEqual({
    source: "github-actions",
    url: "https://github.com/acme/api/actions/runs/42",
    repository: "acme/api",
    commit: "abc123",
    ref: "main",
    author: "octocat",
    metadata: { workflow: "Deploy" },
  });
  // On GitHub Enterprise the repository is a URL, so links go to the right host.
  expect(ciContext({ ...env, GITHUB_SERVER_URL: "https://git.acme.dev" })?.repository).toBe("https://git.acme.dev/acme/api");
});

test("GitLab, CircleCI, Buildkite and Vercel each fill what they know", () => {
  expect(
    ciContext({
      GITLAB_CI: "true",
      CI_PIPELINE_URL: "https://gitlab.com/acme/api/-/pipelines/7",
      CI_PROJECT_URL: "https://gitlab.com/acme/api",
      CI_PROJECT_PATH: "acme/api",
      CI_COMMIT_SHA: "def",
      CI_COMMIT_REF_NAME: "release",
      GITLAB_USER_LOGIN: "jo",
      CI_ENVIRONMENT_NAME: "production",
    }),
  ).toEqual({
    source: "gitlab",
    url: "https://gitlab.com/acme/api/-/pipelines/7",
    environment: "production",
    repository: "https://gitlab.com/acme/api",
    commit: "def",
    ref: "release",
    author: "jo",
    metadata: {},
  });
  expect(
    ciContext({
      CIRCLECI: "true",
      CIRCLE_BUILD_URL: "https://circleci.com/gh/acme/api/9",
      CIRCLE_REPOSITORY_URL: "git@github.com:acme/api.git",
      CIRCLE_SHA1: "c1",
      CIRCLE_BRANCH: "main",
      CIRCLE_USERNAME: "sam",
    }),
  ).toMatchObject({ source: "circleci", repository: "https://github.com/acme/api", commit: "c1", ref: "main", author: "sam" });
  expect(ciContext({ CIRCLECI: "true", CIRCLE_PROJECT_USERNAME: "acme", CIRCLE_PROJECT_REPONAME: "api", CIRCLE_TAG: "v2", CIRCLE_BRANCH: "" })).toMatchObject({
    repository: "acme/api",
    ref: "v2",
  });
  expect(
    ciContext({
      BUILDKITE: "true",
      BUILDKITE_BUILD_URL: "https://buildkite.com/acme/api/builds/3",
      BUILDKITE_REPO: "https://github.com/acme/api.git",
      BUILDKITE_COMMIT: "b1",
      BUILDKITE_TAG: "",
      BUILDKITE_BRANCH: "main",
      BUILDKITE_BUILD_CREATOR: "ana",
      BUILDKITE_PIPELINE_SLUG: "api",
    }),
  ).toEqual({
    source: "buildkite",
    url: "https://buildkite.com/acme/api/builds/3",
    repository: "https://github.com/acme/api",
    commit: "b1",
    ref: "main",
    author: "ana",
    metadata: { pipeline: "api" },
  });
  expect(
    ciContext({
      VERCEL: "1",
      VERCEL_URL: "api-abc.vercel.app",
      VERCEL_ENV: "preview",
      VERCEL_GIT_PROVIDER: "github",
      VERCEL_GIT_REPO_OWNER: "acme",
      VERCEL_GIT_REPO_SLUG: "api",
      VERCEL_GIT_COMMIT_SHA: "v1",
      VERCEL_GIT_COMMIT_REF: "feat",
      VERCEL_GIT_COMMIT_AUTHOR_LOGIN: "lee",
    }),
  ).toEqual({ source: "vercel", url: "https://api-abc.vercel.app", environment: "preview", repository: "acme/api", commit: "v1", ref: "feat", author: "lee", metadata: {} });
  expect(ciContext({ VERCEL: "1", VERCEL_GIT_PROVIDER: "gitlab", VERCEL_GIT_REPO_OWNER: "acme", VERCEL_GIT_REPO_SLUG: "api" })?.repository).toBe("https://gitlab.com/acme/api");
  expect(ciContext({})).toBeNull();
});

test("flags win over the CI's values, and outside CI the source is the CLI", () => {
  const context = ciContext({ GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "acme/api", GITHUB_RUN_ID: "1", GITHUB_SHA: "ci", GITHUB_REF_NAME: "main", GITHUB_WORKFLOW: "Deploy" });
  expect(withCiDefaults({ name: "x", commit: "mine", url: "https://example.com", metadata: { workflow: "override" } }, context)).toEqual({
    name: "x",
    commit: "mine",
    url: "https://example.com",
    repository: "acme/api",
    ref: "main",
    source: "github-actions",
    metadata: { workflow: "override" },
  });
  expect(withCiDefaults({ name: "x" }, null)).toEqual({ name: "x", source: "cli" });
  expect(withCiDefaults({ name: "x", source: "deploy-bot" }, null)).toEqual({ name: "x", source: "deploy-bot" });
});

test("repository URLs are made browsable", () => {
  expect(repositoryUrl("git@github.com:acme/api.git")).toBe("https://github.com/acme/api");
  expect(repositoryUrl("ssh://git@gitlab.com/acme/api.git")).toBe("https://gitlab.com/acme/api");
  expect(repositoryUrl("https://github.com/acme/api.git")).toBe("https://github.com/acme/api");
  expect(repositoryUrl(undefined)).toBeUndefined();
});
