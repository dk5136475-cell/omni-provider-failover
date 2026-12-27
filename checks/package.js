// Test a fresh consumer of the exact tarball without fetching anything.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'omni-consumer-'));
const npm = (args, cwd) => execFileSync(process.execPath, [process.env.npm_execpath, ...args],
  { cwd, encoding: 'utf8', env: { ...process.env, npm_config_ignore_scripts: 'true' } });

try {
  const [artifact] = JSON.parse(npm(['pack', '--json', '--pack-destination', dir]));
  assert.deepEqual(artifact.files.map(f => f.path).sort(), [
    'LICENSE', 'README.md', 'example.js', 'examples/http.js', 'index.d.ts', 'index.js', 'package.json'
  ]);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  npm(['install', '--no-audit', '--no-fund', '--offline', './' + artifact.filename], dir);
  writeFileSync(join(dir, 'consumer.js'), [
    "import assert from 'node:assert/strict';",
    "import { createFailover, ProviderHttpError } from 'omni-provider-failover';",
    "const send = createFailover([",
    "  { name: 'one', run() { throw new ProviderHttpError(503); } },",
    "  { name: 'two', run: x => x }",
    "]);",
    "assert.equal((await send('ok')).provider, 'two');",
    "assert.equal((await send('ok')).attempts[0].reason, 'cooldown');"
  ].join('\n'));
  execFileSync(process.execPath, ['consumer.js'], { cwd: dir, stdio: 'inherit' });
  console.log('Verified archive contents, offline installation and ESM import for', artifact.id);
} finally {
  rmSync(dir, { force: true, recursive: true });
}
