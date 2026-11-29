const REPO = "raphaelsalaja/pond";
const API = `https://api.github.com/repos/${REPO}`;

/** What the repository shows of the people around Pond. */
export interface RepoStats {
  stars: number;
  contributors: number;
  releases: number;
}

/** The counts when this was written, for when GitHub doesn't answer. */
const FALLBACK: RepoStats = { stars: 462, contributors: 23, releases: 32 };

const HEADERS = { Accept: "application/vnd.github+json" };
const CACHE = { next: { revalidate: 3600 } };

/** A list's length from one item per page: the last page's number, read from the Link header. */
async function count(path: string): Promise<number | null> {
  const response = await fetch(`${API}/${path}?per_page=1&anon=1`, {
    headers: HEADERS,
    ...CACHE,
  });
  if (!response.ok) return null;
  const last = /[?&]page=(\d+)>; rel="last"/.exec(
    response.headers.get("link") ?? "",
  );
  if (last?.[1]) return Number(last[1]);
  const body: unknown = await response.json();
  return Array.isArray(body) ? body.length : null;
}

interface GitHubRepo {
  stargazers_count: number;
}

/** Checked by hand because zod would land in this bundle. */
function isGitHubRepo(body: unknown): body is GitHubRepo {
  return (
    typeof body === "object" &&
    body !== null &&
    "stargazers_count" in body &&
    typeof body.stargazers_count === "number"
  );
}

async function stars(): Promise<number | null> {
  const response = await fetch(API, { headers: HEADERS, ...CACHE });
  if (!response.ok) return null;
  const body: unknown = await response.json();
  return isGitHubRepo(body) ? body.stargazers_count : null;
}

/** Stars, contributors and releases, refreshed hourly; each falls back on its own. */
export async function getRepoStats(): Promise<RepoStats> {
  try {
    const [starCount, contributors, releases] = await Promise.all([
      stars(),
      count("contributors"),
      count("releases"),
    ]);
    return {
      stars: starCount ?? FALLBACK.stars,
      contributors: contributors ?? FALLBACK.contributors,
      releases: releases ?? FALLBACK.releases,
    };
  } catch {
    return FALLBACK;
  }
}

/** One merged pull request, as a card in the yellow card's field. */
export interface Merge {
  title: string;
  author: string;
  /** How long ago it merged, or null when it came from the snapshot below. */
  ago: string | null;
}

interface GitHubPull {
  title: string;
  merged_at: string | null;
  user: { login: string };
}

function isGitHubPull(pull: unknown): pull is GitHubPull {
  return (
    typeof pull === "object" &&
    pull !== null &&
    "title" in pull &&
    typeof pull.title === "string" &&
    "merged_at" in pull &&
    (pull.merged_at === null || typeof pull.merged_at === "string") &&
    "user" in pull &&
    typeof pull.user === "object" &&
    pull.user !== null &&
    "login" in pull.user &&
    typeof pull.user.login === "string"
  );
}

/** `fix(desktop): reveal folder carets (stacked on #780)` reads as `Reveal folder carets`. */
function tidy(title: string): string {
  const plain = title
    .replace(/^\w+(\([^)]*\))?!?:\s*/, "")
    .replace(/\s*\(stacked on #\d+\)$/, "");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

const UNITS = [
  ["d", 86_400],
  ["h", 3600],
  ["m", 60],
] as const;

function since(iso: string, now: number): string {
  const seconds = (now - Date.parse(iso)) / 1000;
  for (const [unit, size] of UNITS) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${unit} ago`;
  }
  return "just now";
}

/** Recent merges, for when GitHub doesn't answer. */
const SNAPSHOT: Array<Merge> = [
  ["File new Saves with Rules", "raphaelsalaja"],
  ["Classify fileless saves and missing videos honestly", "byJsoo"],
  ["Reveal folder disclosure carets", "byJsoo"],
  [
    "Draw X, Threads and Bluesky posts through the packaged wasm",
    "raphaelsalaja",
  ],
  ["Harvest GitHub repos from a direct fetch before the browser", "byJsoo"],
  ["Use a YouTube Short's display cover for its poster", "raphaelsalaja"],
  ["Validate screenshot color schemes", "byJsoo"],
  ["Keep grid commands and Save stepping on the grid", "raphaelsalaja"],
].map(([title = "", author = ""]) => ({ title, author, ago: null }));

/** The latest merged pull requests, newest first, refreshed hourly. */
export async function getMerges(): Promise<Array<Merge>> {
  try {
    const response = await fetch(
      `${API}/pulls?state=closed&sort=updated&direction=desc&per_page=40`,
      { headers: HEADERS, ...CACHE },
    );
    if (!response.ok) return SNAPSHOT;
    const body: unknown = await response.json();
    if (!Array.isArray(body)) return SNAPSHOT;
    const now = Date.now();
    const merges = body.filter(isGitHubPull).flatMap((pull) =>
      pull.merged_at
        ? [
            {
              title: tidy(pull.title),
              author: pull.user.login,
              ago: since(pull.merged_at, now),
            },
          ]
        : [],
    );
    return merges.length >= 6 ? merges : SNAPSHOT;
  } catch {
    return SNAPSHOT;
  }
}
