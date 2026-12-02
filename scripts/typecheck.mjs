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

function isNodeScript(binPath) {
  if (/\.(?:c|m)?js$/i.test(binPath)) return true;
  if (/\.(?:exe|cmd|bat)$/i.test(binPath)) return false;
  try {
    const head = readFileSync(binPath, 'utf8').slice(0, 64);
    return head.startsWith('#!') && head.includes('node');
  } catch {
    return false;
  }
}

function runBin(binPath, args) {
  const useNode = isNodeScript(binPath);
  const cmd = useNode ? process.execPath : binPath;
  const cmdArgs = useNode ? [binPath, ...args] : args;

  const res = spawnSync(cmd, cmdArgs, { stdio: 'inherit' });
  if (res.error) {
    console.error(`Failed to spawn ${cmd}:`, res.error);
    process.exit(1);
  }
  if (res.signal) {
    console.error(`Process terminated by signal ${res.signal}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const tscBin = resolvePackageBin('typescript', 'tsc');
const configs = ['tsconfig.app.json', 'tsconfig.test.json', 'tsconfig.node.json'];

for (const cfg of configs) {
  console.log(`[typecheck] tsc -p ${cfg} --noEmit`);
  runBin(tscBin, ['-p', cfg, '--noEmit']);
}
console.log('[typecheck] All tsconfig projects passed.');
