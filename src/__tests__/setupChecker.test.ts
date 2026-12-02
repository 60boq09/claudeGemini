import { describe, expect, it } from 'vitest';
import { computeBaseHash, computeFileHash } from '../core/hash';
import { parseWorkspaceDocuments } from '../core/patchApplier';
import { runSetupConsistencyCheck } from '../core/setupChecker';
import type { CarDataset, DatasetFileEntry } from '../core/types';
import { buildAnonymizedFsaeFiles as createAnonymizedFsaeFiles } from './fixtures/anonymizedFsae';

async function buildDataset(rawFiles: Map<string, Uint8Array>): Promise<CarDataset> {
  const files = new Map<string, DatasetFileEntry>();
  const fileHashes = new Map<string, string>();
  const hashInputs: Array<{ normalizedPath: string; bytes: Uint8Array }> = [];
  for (const [k, bytes] of rawFiles) {
    files.set(k, { normalizedPath: k, originalPath: k, bytes });
    fileHashes.set(k, await computeFileHash(bytes));
    hashInputs.push({ normalizedPath: k, bytes });
  }
  return {
    sourceKind: 'zip',
    displayName: 'Setup Test Car',
    baseHash: await computeBaseHash(hashInputs),
    files,
    fileHashes,
    hasSiblingDataAcd: false,
    loadWarnings: [],
  };
}

describe('setupChecker.ts', () => {
  it('separates pre-existing out-of-range base values from newly edited out-of-range values and skips SHOW_CLICKS!=0', async () => {
    const raw = createAnonymizedFsaeFiles();
    const dataset = await buildDataset(raw);
    const docs = parseWorkspaceDocuments(dataset);

    // Anonymized fixture has front DAMP_BUMP=0 (outside setup.ini MIN=500..MAX=5000)
    // and duplicate [DAMP_BUMP_LR] + [TOE_OUT_LF] SHOW_CLICKS=1
    const baseRes = runSetupConsistencyCheck({
      dataset,
      parsedInis: docs.parsedInis,
      filePatches: { iniValues: {} },
    });

    expect(baseRes.hasSetupIni).toBe(true);
    expect(
      baseRes.items.some(
        (i) =>
          i.category === 'base-out-of-range' &&
          i.sourceKey === 'DAMP_BUMP' &&
          (i.setupSection === 'DAMP_BUMP_LF' || i.setupSection === 'DAMP_BUMP_RF')
      )
    ).toBe(true);
    expect(baseRes.items.some((i) => i.category === 'changed-out-of-range')).toBe(false);
    expect(baseRes.notes.some((n) => n.includes('重複セクション'))).toBe(true);

    // Edit FRONT_SHARE to 0.95 (95% > setup.ini FRONT_BIAS MAX=90) -> changed-out-of-range (AC-05-2)
    const editedRes = runSetupConsistencyCheck({
      dataset,
      parsedInis: docs.parsedInis,
      filePatches: {
        iniValues: {
          'brakes.ini': { DATA: { FRONT_SHARE: '0.95' } },
        },
      },
    });
    const biasItem = editedRes.items.find((i) => i.setupSection === 'FRONT_BIAS');
    expect(biasItem).toBeDefined();
    expect(biasItem?.category).toBe('changed-out-of-range');
    expect(biasItem?.currentValue).toBeCloseTo(95, 6);
  });

  it('skips sections with SHOW_CLICKS != 0 and applies epsilon = 1e-6 on FRONT_SHARE * 100', async () => {
    const raw = createAnonymizedFsaeFiles();
    raw.set(
      'setup.ini',
      new TextEncoder().encode(
        [
          '[FRONT_BIAS]',
          'SHOW_CLICKS=0',
          'MIN=30',
          'MAX=90',
          '',
          '[ARB_FRONT]',
          'SHOW_CLICKS=1',
          'MIN=0',
          'MAX=10',
          '',
          '[CAMBER_LF]',
          'SHOW_CLICKS=0',
          '; missing MIN/MAX -> skipped',
          '',
        ].join('\n')
      )
    );
    const dataset = await buildDataset(raw);
    const docs = parseWorkspaceDocuments(dataset);

    // FRONT_SHARE=0.90 -> 90.0 within [30, 90] (even with float representation noise)
    const exactBound = runSetupConsistencyCheck({
      dataset,
      parsedInis: docs.parsedInis,
      filePatches: {
        iniValues: {
          'brakes.ini': { DATA: { FRONT_SHARE: '0.9' } },
        },
      },
    });
    expect(exactBound.items.find((i) => i.setupSection === 'FRONT_BIAS')).toBeUndefined();
    // ARB_FRONT has SHOW_CLICKS=1 -> skipped, noted
    expect(exactBound.items.find((i) => i.setupSection === 'ARB_FRONT')).toBeUndefined();
    expect(exactBound.notes.some((n) => n.includes('ARB_FRONT') && n.includes('SHOW_CLICKS'))).toBe(
      true
    );
  });
});
