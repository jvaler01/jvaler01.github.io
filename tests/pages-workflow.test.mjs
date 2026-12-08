import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const bash = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash';

function step(name) {
  const start = workflow.indexOf(`      - name: ${name}\n`);
  if (start < 0) return '';
  const candidates = [workflow.indexOf('\n      - name:', start + 1), workflow.indexOf('\n  deploy:', start + 1)].filter(
    (end) => end >= 0,
  );
  return workflow.slice(start, candidates.length ? Math.min(...candidates) : undefined);
}

test('preserves the existing Pages triggers', () => {
  assert.match(workflow, /^  push:\n\s+branches:\s*\[\s*main\s*\]/m);
  assert.match(workflow, /^  repository_dispatch:\n\s+types:\s*\[\s*trigger-workflow\s*\]/m);
  assert.match(workflow, /^  workflow_dispatch:\s*$/m);
});

test('checks out the private portfolio with its scoped token', () => {
  const checkout = step('Checkout portfolio');
  for (const value of [
    'uses: actions/checkout@v7',
    'repository: jvaler01/portfolio_modern',
    'ref: main',
    'token: ${{ secrets.PORTFOLIO_READ_TOKEN }}',
    'persist-credentials: false',
  ]) assert.ok(checkout.includes(value), `Missing checkout setting: ${value}`);
});

test('uses the project runtime and a scoped private dependency install', () => {
  assert.ok(workflow.includes('uses: actions/setup-node@v7'));
  assert.ok(workflow.includes("node-version: '24.22.3'"));
  assert.ok(workflow.includes('uses: oven-sh/setup-bun@v2'));
  assert.ok(workflow.includes("bun-version: '1.4.5'"));
  const install = step('Install dependencies');
  assert.ok(install.includes('PORTFOLIO_READ_TOKEN: ${{ secrets.PORTFOLIO_READ_TOKEN }}'));
  assert.ok(install.includes('bun install --frozen-lockfile'));
  assert.equal(workflow.split('${{ secrets.PORTFOLIO_READ_TOKEN }}').length - 1, 2);
  assert.doesNotMatch(workflow, /git\s+config\s+--global|set\s+-x/);
});

test('private install fails without a token and rewrites all supported URLs when provided', () => {
  const install = step('Install dependencies');
  const script = install.split('        run: |\n')[1]?.replace(/^ {10}/gm, '');
  assert.ok(script, 'Missing installation script');
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORTFOLIO_READ_TOKEN: '' };
  const missing = spawnSync(bash, ['--noprofile', '--norc', '-s'], { input: script, env, encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stdout + missing.stderr, /PORTFOLIO_READ_TOKEN/);

  const prefix = `
set -e
bun() {
  test "$#" -eq 2 && test "$1" = install && test "$2" = --frozen-lockfile
  test "$GIT_CONFIG_COUNT" = 3
  test "$GIT_CONFIG_KEY_0" = "url.https://x-access-token:test-token@github.com/jvaler01/orbita-components.insteadOf"
  test "$GIT_CONFIG_KEY_1" = "$GIT_CONFIG_KEY_0" && test "$GIT_CONFIG_KEY_2" = "$GIT_CONFIG_KEY_0"
  test "$GIT_CONFIG_VALUE_0" = "https://github.com/jvaler01/orbita-components"
  test "$GIT_CONFIG_VALUE_1" = "ssh://git@github.com/jvaler01/orbita-components"
  test "$GIT_CONFIG_VALUE_2" = "git@github.com:jvaler01/orbita-components"
  for url in "https://github.com/jvaler01/orbita-components.git" "ssh://git@github.com/jvaler01/orbita-components.git" "git@github.com:jvaler01/orbita-components.git"; do
    test "$(git ls-remote --get-url "$url")" = "https://x-access-token:test-token@github.com/jvaler01/orbita-components.git"
  done
  unrelated="https://github.com/example/orbita-components.git"
  test "$(git ls-remote --get-url "$unrelated")" = "$unrelated"
}
`;
  const valid = spawnSync(bash, ['--noprofile', '--norc', '-s'], {
    input: prefix + script,
    env: { ...env, PORTFOLIO_READ_TOKEN: 'test-token' },
    encoding: 'utf8',
  });
  assert.equal(valid.status, 0, valid.stderr);
  assert.doesNotMatch(valid.stdout + valid.stderr, /test-token/);
});

test('builds and deploys a Pages artifact with supported actions', () => {
  assert.ok(workflow.includes('run: bun run build'));
  assert.ok(workflow.includes('uses: actions/upload-pages-artifact@v4'));
  assert.ok(workflow.includes('path: ./dist'));
  assert.ok(workflow.includes('needs: build'));
  assert.ok(workflow.includes('pages: write'));
  assert.ok(workflow.includes('id-token: write'));
  assert.ok(workflow.includes('name: github-pages'));
  assert.ok(workflow.includes('uses: actions/deploy-pages@v4'));
});
