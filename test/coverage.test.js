import assert from "node:assert/strict";
import test from "node:test";
import { collectLanguageBytes, collectLanguageStats } from "../src/github.js";
import { aggregateStats } from "../src/stats.js";
import { getConfig } from "../src/env.js";
import { renderLanguagesCard, renderStatsCard, renderTopReposCard } from "../src/render/cards.js";
import { truncate } from "../src/render/svg.js";

const owner = { login: "sample" };
const repos = ["one", "two", "three", "four", "empty"].map((name, i) => ({
  name, owner, full_name: `sample/${name}`, pushed_at: `2026-01-0${5 - i}`,
  size: i === 4 ? 0 : 20,
}));

function fixture(coverage, bytes = {}) {
  return aggregateStats(owner, repos, repos, bytes, null, { languageCoverage: coverage, topLanguageCount: 1 });
}

test("one of five repositories contributes bytes even though three are queried", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const name = new URL(url).pathname.split("/").at(-2);
    calls.push(name);
    if (name === "three") return new Response("Unavailable", { status: 503 });
    return Response.json(name === "one" ? { Python: 30, Rust: 10 } : {});
  });
  const warning = t.mock.method(console, "warn", () => {});
  const { bytes, coverage } = await collectLanguageStats([...repos].reverse(), { maxRepos: 3 });
  assert.deepEqual(calls, ["one", "two", "three"]);
  assert.equal(warning.mock.callCount(), 1);
  assert.deepEqual(coverage, { limit: 3, eligible: 4, queried: 3, withBytes: 1, empty: 1, failed: 1, totalBytes: 40 });
  const stats = fixture(coverage, bytes);
  assert.deepEqual(stats.languages, [{ name: "Python", bytes: 30, percent: 75 }]);
  assert.match(renderLanguagesCard(stats), /1 of 5 repos · 3 queried · 1 empty · 1 failed/);
  assert.deepEqual(await collectLanguageBytes(repos, { maxRepos: 1 }), { Python: 30, Rust: 10 });
});

test("disabled collection makes no request and differs from failed collection", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ Python: 4, C: -2 }));
  t.mock.method(console, "warn", () => {});
  const disabled = await collectLanguageStats(repos, { maxRepos: 0 });
  assert.equal(fetch.mock.callCount(), 0);
  assert.match(renderLanguagesCard(fixture(disabled.coverage)), /collection disabled/);
  const failed = await collectLanguageStats(repos, { maxRepos: 1 });
  assert.deepEqual(failed.bytes, {});
  assert.equal(failed.coverage.failed, 1);
  assert.match(renderLanguagesCard(fixture(failed.coverage)), /request failures/);
  assert.match(renderLanguagesCard(fixture(undefined)), /coverage unavailable/);
});

test("rank by stars and forks with latest push as tiebreaker", () => {
  const rows = [
    { ...repos[1], stargazers_count: 4, watchers_count: 100 },
    { ...repos[0], stargazers_count: 3, forks_count: 2 },
    { ...repos[2], stargazers_count: 6 },
  ];
  const stats = aggregateStats(owner, rows, rows, {}, null);
  assert.deepEqual(stats.topRepos.map((repo) => repo.name), ["three", "one", "two"]);
  assert.equal(stats.totals.watchers, stats.totals.stars);
  assert.match(renderTopReposCard(stats), /4 × stars/);
  assert.match(renderStatsCard(stats), />N\/A</);
});

test("keep entire grapheme clusters in a narrow description", () => {
  assert.equal(truncate("第一題", 6), "第一題");
  assert.equal(truncate("🧑‍💻程式開發", 5), "🧑‍💻程…");
});

test("reject a malformed request cap instead of silently using the numeric prefix", () => {
  const previous = process.env;
  try {
    process.env = { TARGET_LOGIN: "sample", MAX_LANGUAGE_REPOS: "2.5" };
    assert.throws(() => getConfig(), /MAX_LANGUAGE_REPOS/);
  } finally {
    process.env = previous;
  }
});
