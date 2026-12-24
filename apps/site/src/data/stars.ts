import { GITHUB_URL } from "../site";

// The star count is read once per build and written into the pages, so a visit never calls GitHub. Each deploy refreshes it.
// GITHUB_TOKEN is optional: without one, GitHub allows 60 requests an hour per IP address, which CI runners share.
async function readStars(): Promise<number | null> {
  const token = process.env.GITHUB_TOKEN;
  try {
    const response = await fetch(GITHUB_URL.replace("https://github.com/", "https://api.github.com/repos/"), {
      headers: { accept: "application/vnd.github+json", "user-agent": "loglane-site", ...(token && { authorization: `Bearer ${token}` }) },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const { stargazers_count: stars } = (await response.json()) as { stargazers_count?: unknown };
    if (typeof stars !== "number") throw new Error("GitHub's answer has no star count");
    return stars;
  } catch (error) {
    // The button works without a count, so a build never fails for one.
    console.warn(`No GitHub star count: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

const stars = await readStars();

/** "84", "1.2K", or null when there is none to show. */
export const STARS = stars ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(stars) : null;
