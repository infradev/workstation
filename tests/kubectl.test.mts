// kubectl comes from the Google Cloud CLI: its package of the cloud-sdk repository is a dispatcher that picks the kubectl that fits each cluster,
// and its epoch (1:) made it win over the package of pkgs.k8s.io. Two repositories for one package left the choice to an epoch.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEBIAN_VARS, get, records, strings, yamlOf } from './support.mts';

const vars = yamlOf(DEBIAN_VARS);

test('kubectl has one source, the cloud-sdk repository of Google', () => {
  const repositories = records(get(vars, 'repositories'));
  assert.ok(
    repositories.some((item) => item.name === 'gcloud'),
    'the cloud-sdk repository is in the list',
  );
  assert.deepEqual(
    repositories.filter((item) => String(item.uris).includes('pkgs.k8s.io')).map((item) => item.name),
    [],
    'a second repository for kubectl',
  );
  assert.ok(strings(get(vars, 'packages')).includes('kubectl'));
  assert.ok(strings(get(vars, 'packages')).includes('google-cloud-cli'));
});
