// Claude Code and APM install into the profile that CLAUDE_CONFIG_DIR names. The play sets it to the default profile, so a value from the shell
// that runs the playbook does not send the plugins and the skills into another profile, which apm.lock.yaml does not record.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANSIBLE_YML, get, yamlOf } from './support.mts';

test('the play sets CLAUDE_CONFIG_DIR to the default profile of the user', () => {
  const [play] = yamlOf(ANSIBLE_YML) as unknown[];
  assert.equal(get(play, 'environment', 'CLAUDE_CONFIG_DIR'), '{{ local_home }}/.claude');
});
