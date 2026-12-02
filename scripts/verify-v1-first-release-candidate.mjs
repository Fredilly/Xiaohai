import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const manifestPath = new URL('../docs/V1_FIRST_RELEASE_CANDIDATE.json', import.meta.url);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

requireCondition(
  git('rev-parse', manifest.base.ref) === manifest.base.commit,
  `BASE_REF_MOVED:${manifest.base.ref}`,
);

for (const commit of [
  manifest.implementation.commit,
  manifest.implementation.preservedCoreCommit,
  ...manifest.requiredSecurityCommits,
  ...manifest.requiredBusinessCommits,
]) {
  git('cat-file', '-e', `${commit}^{commit}`);
  execFileSync('git', ['merge-base', '--is-ancestor', commit, 'HEAD'], { stdio: 'ignore' });
}

const productionEnvironment = readFileSync(
  new URL('../.env.production.example', import.meta.url),
  'utf8',
);
for (const [key, expected] of Object.entries(manifest.deferredFeatureDefaults)) {
  requireCondition(
    productionEnvironment.split(/\r?\n/).includes(`${key}=${expected}`),
    `UNSAFE_DEFERRED_DEFAULT:${key}`,
  );
}

for (const marker of manifest.requiredRuntimeMarkers) {
  requireCondition(
    readFileSync(marker.file, 'utf8').includes(marker.text),
    `MISSING_MARKER:${marker.file}`,
  );
}

const journal = readFileSync('packages/db/migrations/meta/_journal.json', 'utf8');
for (const tag of manifest.migration.forbiddenTags) {
  requireCondition(journal.includes(tag), `SOURCE_EVIDENCE_MISSING:${tag}`);
}
requireCondition(
  !manifest.migration.forbiddenTags.includes(manifest.migration.releaseTag),
  'RELEASE_MIGRATION_INCLUDES_DEFERRED_SCHEMA',
);

const changedFiles = git(
  'diff',
  '--name-only',
  manifest.base.commit,
  manifest.implementation.commit,
)
  .split('\n')
  .filter(Boolean);

process.stdout.write(
  `${JSON.stringify(
    {
      status: 'PASS',
      baseCommit: manifest.base.commit,
      implementationCommit: git('rev-parse', manifest.implementation.commit),
      changedFileCountForReview: changedFiles.length,
      releaseMigration: manifest.migration.releaseTag,
      deferredFeatures: manifest.deferredFeatureDefaults,
    },
    null,
    2,
  )}\n`,
);
