import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

function resolvePackageBin(pkgName, binName) {
  const pkgJsonPath = require.resolve(`${pkgName}/package.json`);
  const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[binName];
  if (!rel) {
    throw new Error(`Could not resolve bin "${binName}" in ${pkgName}`);
  }
  return path.resolve(path.dirname(pkgJsonPath), rel);
}

function runNodeScript(scriptPath, args = []) {
  const res = spawnSync(process.execPath, [scriptPath, ...args], { stdio: 'inherit' });
  if (res.error) {
    console.error(`Failed to run ${scriptPath}:`, res.error);
    process.exit(1);
  }
  if (res.signal) {
    console.error(`Terminated by signal ${res.signal}: ${scriptPath}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const vitestBin = resolvePackageBin('vitest', 'vitest');
const viteBin = resolvePackageBin('vite', 'vite');

console.log('=== 1/4 Typecheck ===');
runNodeScript(path.resolve('scripts/typecheck.mjs'));

console.log('=== 2/4 Vitest ===');
runNodeScript(vitestBin, ['run']);

console.log('=== 3/4 Production Build ===');
runNodeScript(viteBin, ['build']);

console.log('=== 4/4 Verify Dist CSP & Zero External URLs ===');
runNodeScript(path.resolve('scripts/verify-dist.mjs'));

console.log('=== ALL CHECKS PASSED ===');
