// Each Claude Code marketplace is pinned to a commit, except the official one: Claude Code refuses `claude-plugins-official#<sha>` ("The name is
// reserved for official Anthropic marketplaces, which follow a branch or tag"), and the repository has no tag. Without this exception the
// marketplace is never added, and every plugin of `@claude-plugins-official` fails to install.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE_VARS, get, records, yamlOf } from './support.mts';

const marketplaces = records(get(yamlOf(BASE_VARS), 'ai', 'marketplaces'));
const OFFICIAL = 'anthropics/claude-plugins-official';

test('the official marketplace follows the branch main, and every other marketplace is pinned to a full commit', () => {
  const official = marketplaces.find((item) => item.repo === OFFICIAL);
  assert.equal(official?.ref, 'main');
  for (const item of marketplaces.filter((entry) => entry.repo !== OFFICIAL))
    assert.match(String(item.ref), /^[0-9a-f]{40}$/, `${item.repo} must be pinned to a full commit`);
});
