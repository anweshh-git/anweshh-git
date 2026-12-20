import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'profile', 'config.json');
const OUT_DIR = path.join(ROOT, 'profile', 'data');
const OUT_PATH = path.join(OUT_DIR, 'github.json');
const GRAPHQL_URL = 'https://api.github.com/graphql';

const token = process.env.GITHUB_TOKEN?.trim();
if (!token) {
  console.log('No GITHUB_TOKEN found; skipping GitHub data fetch (existing data or sample data will be used).');
  process.exit(0);
}

const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
const username = config.username;

async function graphql(query, variables = {}) {
  const res = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': `${username}-profile-cards`,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${body}`);
  }

  const json = await res.json();
  if (json.errors?.length) {
    const messages = json.errors.map((e) => e.message).join('; ');
    throw new Error(`GitHub GraphQL errors: ${messages}`);
  }
  return json.data;
}

const SUMMARY_QUERY = `
query($login: String!) {
  user(login: $login) {
    followers {
      totalCount
    }
    pullRequests(states: [OPEN, CLOSED, MERGED]) {
      totalCount
    }
    issues(states: [OPEN, CLOSED]) {
      totalCount
    }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      totalCount
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalRepositoryContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
            weekday
          }
        }
      }
    }
  }
}
`;

const REPOS_QUERY = `
query($login: String!, $cursor: String) {
  user(login: $login) {
    repositories(
      first: 100
      after: $cursor
      ownerAffiliations: OWNER
      isFork: false
      privacy: PUBLIC
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}
`;

async function main() {
  console.log(`Fetching public GitHub data for @${username}...`);
  const summaryData = await graphql(SUMMARY_QUERY, { login: username });
  const user = summaryData.user;
  if (!user) {
    throw new Error(`GitHub user "${username}" not found.`);
  }

  let cursor = null;
  let hasNextPage = true;
  let stars = 0;
  let repoCount = user.repositories.totalCount;
  const languageTotals = new Map();

  while (hasNextPage) {
    const page = await graphql(REPOS_QUERY, { login: username, cursor });
    const repoConn = page.user.repositories;
    repoCount = repoConn.totalCount;

    for (const repo of repoConn.nodes ?? []) {
      stars += repo.stargazerCount ?? 0;
      for (const edge of repo.languages?.edges ?? []) {
        const name = edge.node?.name;
        const size = edge.size ?? 0;
        const color = edge.node?.color ?? '#888888';
        if (!name || size <= 0) continue;
        const prev = languageTotals.get(name) ?? { name, size: 0, color };
        prev.size += size;
        if (!prev.color && color) prev.color = color;
        languageTotals.set(name, prev);
      }
    }

    hasNextPage = repoConn.pageInfo?.hasNextPage ?? false;
    cursor = repoConn.pageInfo?.endCursor ?? null;
  }

  const languages = [...languageTotals.values()]
    .sort((a, b) => b.size - a.size);
  const totalLanguageBytes = languages.reduce((sum, l) => sum + l.size, 0);

  const cc = user.contributionsCollection;
  const calendar = cc.contributionCalendar;

  const output = {
    username,
    fetchedAt: new Date().toISOString(),
    stats: {
      commits: cc.totalCommitContributions + (cc.restrictedContributionsCount ?? 0),
      prs: Math.max(user.pullRequests.totalCount, cc.totalPullRequestContributions),
      issues: Math.max(user.issues.totalCount, cc.totalIssueContributions),
      stars,
      repos: repoCount,
      followers: user.followers.totalCount,
      totalContributions: calendar.totalContributions,
    },
    languages: languages.map((lang) => ({
      name: lang.name,
      size: lang.size,
      percent: totalLanguageBytes > 0 ? Number(((lang.size / totalLanguageBytes) * 100).toFixed(2)) : 0,
      color: lang.color,
    })),
    calendar: {
      totalContributions: calendar.totalContributions,
      weeks: calendar.weeks,
    },
  };

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(OUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(`Saved GitHub data to ${path.relative(ROOT, OUT_PATH)}.`);
  console.log(
    `Stats: commits=${output.stats.commits}, prs=${output.stats.prs}, issues=${output.stats.issues}, stars=${output.stats.stars}, repos=${output.stats.repos}, followers=${output.stats.followers}`
  );
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
