import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { WishboneFrontViewSvg } from '../components/charts/WishboneFrontViewSvg';
import { ErrorBoundary } from '../components/common/ErrorBoundary';
import { LutPasteModal } from '../components/modals/LutPasteModal';
import { computeBaseHash, computeFileHash } from '../core/hash';
import { createPresetDataset } from '../core/preset';
import { createSnapshotExportJson, serializeSnapshotExportJson } from '../core/snapshot';
import type { CarDataset, DatasetFileEntry } from '../core/types';
import { buildAnonymizedFsaeFiles } from './fixtures/anonymizedFsae';

async function buildAnonymizedDataset(extraWarnings = false): Promise<CarDataset> {
  const raw = buildAnonymizedFsaeFiles();
  const files = new Map<string, DatasetFileEntry>();
  const fileHashes = new Map<string, string>();
  const hashInputs: Array<{ normalizedPath: string; bytes: Uint8Array }> = [];
  for (const [k, bytes] of raw) {
    files.set(k, { normalizedPath: k, originalPath: k, bytes });
    fileHashes.set(k, await computeFileHash(bytes));
    hashInputs.push({ normalizedPath: k, bytes });
  }
  return {
    sourceKind: 'zip',
    displayName: 'Anonymized FSAE Car',
    baseHash: await computeBaseHash(hashInputs),
    files,
    fileHashes,
    hasSiblingDataAcd: true,
    loadWarnings: extraWarnings
      ? [
          {
            id: 'lw-case-dup',
            severity: 'warning',
            origin: 'base-data',
            file: 'POWER.LUT',
            messageJa: '大文字・小文字のみ異なる重複ファイル名があります（"power.lut" と "POWER.LUT"）。',
          },
        ]
      : [],
  };
}

function makeIsolatedPersistOpts(tag: string) {
  return {
    idbFactory: new IDBFactory(),
    storage: null,
    channelName: `ui-acc-${tag}-${Date.now()}`,
  };
}

describe('uiAcceptance.test.tsx', () => {
  it('renders trial preset banner (FR-01-2), preserves edits across Easy/Detail mode switches (AC-03-1), and opens tooltips & undefined fields (NFR-02)', async () => {
    const preset = await createPresetDataset();
    // Remove PICKUP_REAR_HEIGHT from car.ini to also verify NFR-02 undefined disabled state
    const carModified = new TextDecoder()
      .decode(preset.files.get('car.ini')!.bytes)
      .replace('PICKUP_REAR_HEIGHT=-0.21\r\n', '');
    preset.files.set('car.ini', {
      normalizedPath: 'car.ini',
      originalPath: 'car.ini',
      bytes: new TextEncoder().encode(carModified),
    });

    render(<App initialDataset={preset} persistenceOptions={makeIsolatedPersistOpts('mode')} />);

    // FR-01-2: Trial sample banner mentions no 3D models & cannot drive standalone in AC
    const trialBanner = screen.getByTestId('preset-trial-banner');
    expect(trialBanner.textContent).toContain('3D モデル');
    expect(trialBanner.textContent).toContain('そのまま単独では AC で走行できません');

    // Opus Audit Part B M1: Typing decimal value ("12." -> "12.8") while focused MUST NOT drop the decimal point!
    const fuelInput = screen.getByLabelText('初期燃料量') as HTMLInputElement;
    fireEvent.focus(fuelInput);
    fireEvent.change(fuelInput, { target: { value: '5.' } });
    expect(fuelInput.value).toBe('5.');
    fireEvent.change(fuelInput, { target: { value: '5.8' } });
    expect(fuelInput.value).toBe('5.8');
    fireEvent.blur(fuelInput);
    expect(fuelInput.value).toBe('5.8');
    // Reset fuel back to keep change count assertion clean
    fireEvent.click(screen.getByRole('button', { name: '初期燃料量 を元に戻す' }));

    // NFR-02: Tooltip opens on hover (and dismisses on Escape) as well as click
    const helpBtn = screen.getByRole('button', { name: '車両総重量 の解説を表示' });
    fireEvent.mouseEnter(helpBtn);
    expect(screen.getByRole('tooltip').textContent).toContain('コーナー固有振動数');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.click(helpBtn);
    expect(screen.getByText(/コーナー固有振動数/)).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });

    // AC-03-1: Edit TOTALMASS in easy mode -> switch to detail -> switch back to easy -> value & badge retained
    const massInput = screen.getByLabelText('車両総重量') as HTMLInputElement;
    fireEvent.change(massInput, { target: { value: '295' } });
    fireEvent.blur(massInput);
    expect(screen.getByTestId('header-change-badge').textContent).toContain('1');

    fireEvent.click(screen.getByRole('button', { name: '詳細モード' }));
    // Undefined key PICKUP_REAR_HEIGHT renders disabled grey state (NFR-02)
    const disabledPickup = document.querySelector('[data-param-id="car.pickup_r"]');
    expect(disabledPickup?.getAttribute('data-param-disabled')).toBe('true');
    expect(disabledPickup?.textContent).toContain('未定義');

    fireEvent.click(screen.getByRole('button', { name: 'かんたんモード' }));
    expect((screen.getByLabelText('車両総重量') as HTMLInputElement).value).toBe('295');
    expect(screen.getByTestId('header-change-badge').textContent).toContain('1');
  });

  it('AC-04-1: updates all 4 tabs, SVG visualizations, and suspension metrics in real time (< 1000ms local / < 3000ms CI)', async () => {
    const fsae = await buildAnonymizedDataset(true);
    render(<App initialDataset={fsae} persistenceOptions={makeIsolatedPersistOpts('ac04')} />);

    // Case-duplicate load warning banner renders
    expect(screen.getByTestId('load-warnings-banner').textContent).toContain('大文字・小文字');

    const t0 = performance.now();

    // Tab 1: Body -> edit TOTALMASS & WHEELBASE -> CG SVG updates
    const wbBefore = screen.getByTestId('cg-wheelbase-label').textContent;
    const wbInput = screen.getByLabelText('ホイールベース') as HTMLInputElement;
    fireEvent.change(wbInput, { target: { value: '1650' } });
    fireEvent.blur(wbInput);
    expect(screen.getByTestId('cg-wheelbase-label').textContent).not.toBe(wbBefore);
    expect(screen.getByTestId('cg-wheelbase-label').textContent).toContain('1650');

    // Tab 2: Suspension -> edit FRONT SPRING_RATE -> ride frequency updates + heave metrics shown
    fireEvent.click(screen.getByRole('tab', { name: /サスペンション/ }));
    const freqBefore = screen.getByTestId('susp-metrics-front-freq').textContent;
    const springInput = screen.getByLabelText('フロント ホイールレート（バネ定数）') as HTMLInputElement;
    fireEvent.change(springInput, { target: { value: '60' } });
    fireEvent.blur(springInput);
    expect(screen.getByTestId('susp-metrics-front-freq').textContent).not.toBe(freqBefore);
    // Separate bump & rebound zeta both present + heave reference card present
    expect(screen.getByTestId('susp-metrics-front-zeta-bump').textContent).toBe('0.00');
    expect(screen.getByTestId('susp-metrics-front').textContent).toContain('ヒーブ合成参考値');
    // Check detail mode renders DWB SVG & HEAVE_FRONT cleanly
    fireEvent.click(screen.getByRole('button', { name: '詳細モード' }));
    expect(screen.getAllByTestId('wishbone-front-view-svg').length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', { name: 'かんたんモード' }));

    // Tab 3: Powertrain -> edit LUT row 1 torque + FINAL ratio -> PowerCurve SVG & ShiftChart SVG update
    fireEvent.click(screen.getByRole('tab', { name: /パワー・駆動系/ }));
    const torquePathBefore = screen.getByTestId('power-curve-torque-path').getAttribute('d');
    const row6Torque = screen.getByLabelText('行 7 トルク') as HTMLInputElement;
    fireEvent.change(row6Torque, { target: { value: '85' } });
    expect(screen.getByTestId('power-curve-torque-path').getAttribute('d')).not.toBe(torquePathBefore);

    const maxSpeedBefore = screen.getByTestId('shift-maxspeed-1').textContent;
    const finalInput = screen.getByLabelText('ファイナルギア比（最終減速比）') as HTMLInputElement;
    fireEvent.change(finalInput, { target: { value: '5.0' } });
    fireEvent.blur(finalInput);
    expect(screen.getByTestId('shift-maxspeed-1').textContent).not.toBe(maxSpeedBefore);

    // Tab 4: Tyre & Brake -> adjust front longitudinal grip slider & brake FRONT_SHARE
    fireEvent.click(screen.getByRole('tab', { name: /タイヤ・ブレーキ/ }));
    const gripSlider = screen.getByLabelText('フロント 縦グリップ倍率（加速・制動）') as HTMLInputElement;
    fireEvent.change(gripSlider, { target: { value: '120' } });
    expect(screen.getByTestId('grip-pct-FRONT-longitudinal').textContent).toBe('120%');

    const brakeShareInput = screen.getByLabelText('ブレーキ前後配分（フロント側 %）') as HTMLInputElement;
    fireEvent.change(brakeShareInput, { target: { value: '95' } });
    fireEvent.blur(brakeShareInput);

    // Verify Detail mode renders cleanly on Powertrain & TyreBrake too
    fireEvent.click(screen.getByRole('button', { name: '詳細モード' }));
    expect(screen.getByText(/連動サーマルセクション/)).toBeTruthy();

    const elapsed = performance.now() - t0;
    const limitMs = process.env.CI ? 3000 : 1000;
    expect(elapsed).toBeLessThan(limitMs);

    // Review tab: verify AC-05-2 setup.ini reference warning for FRONT_SHARE=95% AND export remains enabled
    fireEvent.click(screen.getByRole('tab', { name: /確認・書き出し/ }));
    const setupSection = screen.getByTestId('setup-check-section');
    expect(setupSection.textContent).toContain('今回の変更で範囲外になった項目');
    expect(setupSection.textContent).toContain('FRONT_BIAS');
    const exportBtn = screen.getByTestId('export-zip-button') as HTMLButtonElement;
    expect(exportBtn.disabled).toBe(false);
  });

  it('AC-05-1, FR-05-3, FR-05-4: blocks ZIP export only on user-edit errors, resets diffs, and switches install guide by ZIP layout', async () => {
    const fsae = await buildAnonymizedDataset();
    render(<App initialDataset={fsae} persistenceOptions={makeIsolatedPersistOpts('ac05')} />);

    // Base data has DAMP_BUMP=0 outside setup.ini -> Review tab must NOT disable ZIP download!
    fireEvent.click(screen.getByRole('tab', { name: /確認・書き出し/ }));
    expect(screen.getByTestId('setup-check-section').textContent).toContain('元データから範囲外だった項目');
    expect((screen.getByTestId('export-zip-button') as HTMLButtonElement).disabled).toBe(false);

    // FR-05-4: Switch ZIP layout radio and verify AC install guide updates
    expect(screen.getByTestId('ac-install-guide').textContent).toContain('data/ フォルダ入り ZIP 用');
    fireEvent.click(screen.getByLabelText(/中身のみフラット ZIP/));
    expect(screen.getByTestId('ac-install-guide').textContent).toContain('中身のみフラット ZIP 用');

    // AC-05-1: User edits GEAR_R to +1.0 -> blocking error -> ZIP button disabled === true!
    fireEvent.click(screen.getByRole('tab', { name: /パワー・駆動系/ }));
    const gearRInput = screen.getByLabelText('リバースギア比 (GEAR_R)') as HTMLInputElement;
    fireEvent.change(gearRInput, { target: { value: '1.0' } });
    fireEvent.blur(gearRInput);

    fireEvent.click(screen.getByRole('tab', { name: /確認・書き出し/ }));
    expect((screen.getByTestId('export-zip-button') as HTMLButtonElement).disabled).toBe(true);

    // FR-05-3: Reset the single GEAR_R diff -> error clears & ZIP button re-enables!
    fireEvent.click(screen.getByRole('button', { name: '戻す' }));
    expect((screen.getByTestId('export-zip-button') as HTMLButtonElement).disabled).toBe(false);
  });

  it('AC-01-3 & AC-06-3: prompts overwrite confirmation on import with edits, and previews snapshot mismatch before applying', async () => {
    const preset = await createPresetDataset();
    const otherCar = await buildAnonymizedDataset();
    render(<App initialDataset={preset} persistenceOptions={makeIsolatedPersistOpts('snap')} />);

    // Make an edit on BodyTab so hasChanges === true
    const massInput = screen.getByLabelText('車両総重量') as HTMLInputElement;
    fireEvent.change(massInput, { target: { value: '305' } });
    fireEvent.blur(massInput);

    // Open Import modal and click load preset -> MUST show overwrite confirmation dialog (AC-01-3)
    fireEvent.click(screen.getByRole('button', { name: '車両データ読込' }));
    fireEvent.click(screen.getByRole('button', { name: /試用サンプル車両/ }));
    expect(screen.getByText('編集中の変更を上書きしますか？')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
    fireEvent.click(screen.getAllByRole('button', { name: '閉じる' })[0]);

    // AC-06-3: Paste a snapshot JSON exported from a DIFFERENT base car (baseHash mismatch)
    const foreignSnap = createSnapshotExportJson({
      baseHash: otherCar.baseHash,
      fileHashes: otherCar.fileHashes,
      name: '別車両からのスナップショット',
      memo: 'テスト',
      filePatches: {
        iniValues: {
          'car.ini': {
            HEADER: { VERSION: '999' }, // non-whitelisted -> inapplicable
            BASIC: { TOTALMASS: '255' }, // whitelisted -> applicable
          },
        },
      },
    });
    const jsonText = serializeSnapshotExportJson(foreignSnap);

    fireEvent.click(screen.getByRole('button', { name: /スナップショット/ }));
    const textarea = screen.getByPlaceholderText(/スナップショット JSON をここに貼り付けて/);
    fireEvent.change(textarea, { target: { value: jsonText } });
    fireEvent.click(screen.getByRole('button', { name: '貼り付けた JSON を検証して確認へ進む' }));

    // Preview must show baseHash mismatch & applicable/inapplicable lists WITHOUT auto-overwriting TOTALMASS yet!
    const preview = screen.getByTestId('snapshot-import-preview');
    expect(preview.textContent).toContain('baseHash 不一致');
    expect(within(preview).getByText(/適用可能項目（1 件）/)).toBeTruthy();
    expect(within(preview).getByText(/適用不可項目（除外: 1 件）/)).toBeTruthy();
    // TOTALMASS is STILL 305 prior to user confirmation!
    expect((screen.getByLabelText('車両総重量') as HTMLInputElement).value).toBe('305');

    // Now confirm apply -> TOTALMASS becomes 255!
    fireEvent.click(screen.getByTestId('confirm-apply-snapshot-button'));
    expect((screen.getByLabelText('車両総重量') as HTMLInputElement).value).toBe('255');
  });

  it('shows HTTPS/localhost warning screen outside Provider when isSecureContext is false (Opus Audit Part B M2)', async () => {
    const origDesc = Object.getOwnPropertyDescriptor(window, 'isSecureContext');
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    try {
      render(<App />);
      const alertScreen = await screen.findByTestId('insecure-context-screen');
      expect(alertScreen.textContent).toContain('HTTPS または localhost で開いてください');
    } finally {
      if (origDesc) {
        Object.defineProperty(window, 'isSecureContext', origDesc);
      } else {
        Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
      }
    }
  });

  it('keeps decimal input intact when continuing to type after pressing Enter while focused (Part B Round 2 Must-2)', async () => {
    const preset = await createPresetDataset();
    render(<App initialDataset={preset} persistenceOptions={makeIsolatedPersistOpts('enter-dec')} />);

    const massInput = screen.getByLabelText('車両総重量') as HTMLInputElement;
    fireEvent.focus(massInput);
    fireEvent.change(massInput, { target: { value: '275.5' } });
    fireEvent.keyDown(massInput, { key: 'Enter' });
    expect(massInput.value).toBe('275.5');

    // User stays focused, deletes "5" leaving trailing decimal "275.", then types "8" -> MUST NOT clobber "275." to "275"!
    fireEvent.change(massInput, { target: { value: '275.' } });
    expect(massInput.value).toBe('275.');
    fireEvent.change(massInput, { target: { value: '275.8' } });
    expect(massInput.value).toBe('275.8');
    fireEvent.blur(massInput);
    expect(massInput.value).toBe('275.8');
  });

  it('jumps from ReviewExportTab error directly to the target input (not tooltip button) and disables snapshot apply when 0 items are applicable', async () => {
    const preset = await createPresetDataset();
    const otherCar = await buildAnonymizedDataset();
    render(<App initialDataset={preset} persistenceOptions={makeIsolatedPersistOpts('jump-snap')} />);

    // 0 errors/warnings -> validation-ok-banner is shown on ReviewExportTab
    fireEvent.click(screen.getByRole('tab', { name: /確認・書き出し/ }));
    expect(screen.getByTestId('validation-ok-banner').textContent).toContain('エラー・警告はありません');

    // Trigger a blocking error on GEAR_R (+1.0), return to ReviewExportTab, and click 該当項目へ移動
    fireEvent.click(screen.getByRole('tab', { name: /パワー・駆動系/ }));
    const gearRInput = screen.getByLabelText('リバースギア比 (GEAR_R)') as HTMLInputElement;
    fireEvent.change(gearRInput, { target: { value: '1.0' } });
    fireEvent.blur(gearRInput);

    fireEvent.click(screen.getByRole('tab', { name: /確認・書き出し/ }));
    const jumpBtn = screen.getByRole('button', { name: '該当項目へ移動' });
    fireEvent.click(jumpBtn);

    // Wait for deferred focus inside handleJumpToIssue (window.setTimeout(..., 40))
    const focusedGearR = screen.getByLabelText('リバースギア比 (GEAR_R)') as HTMLInputElement;
    await waitFor(() => {
      expect(document.activeElement).toBe(focusedGearR);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();

    // Snapshot with 0 applicable items must disable confirm-apply-snapshot-button
    const inapplicableSnap = createSnapshotExportJson({
      baseHash: otherCar.baseHash,
      fileHashes: otherCar.fileHashes,
      name: '適用可能 0 件スナップショット',
      memo: '',
      filePatches: {
        iniValues: {
          'car.ini': {
            HEADER: { VERSION: '999' },
          },
        },
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /スナップショット/ }));
    const textarea = screen.getByPlaceholderText(/スナップショット JSON をここに貼り付けて/);
    fireEvent.change(textarea, { target: { value: serializeSnapshotExportJson(inapplicableSnap) } });
    fireEvent.click(screen.getByRole('button', { name: '貼り付けた JSON を検証して確認へ進む' }));

    const applyBtn = screen.getByTestId('confirm-apply-snapshot-button') as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);
    expect(screen.getByTestId('snapshot-import-preview').textContent).toContain('適用できる変更項目が 0 件');
  });

  const baseDwbCoords = {
    carTopFront: [0.38, -0.025, 0.13] as [number, number, number],
    carTopRear: [0.38, -0.025, -0.13] as [number, number, number],
    carBottomFront: [0.355, -0.135, 0.14] as [number, number, number],
    carBottomRear: [0.355, -0.135, -0.14] as [number, number, number],
    tyreTop: [0.05, 0.085, 0] as [number, number, number],
    tyreBottom: [0.032, -0.108, 0.015] as [number, number, number],
    trackM: 1.22,
    tyreRadiusM: 0.228,
    tyreWidthM: 0.185,
    rimRadiusM: 0.135,
  };

  it('DWB SVG: integrates out-of-view bottom/top RC labels without duplicate signs or overlay arrows', () => {
    const { rerender } = render(
      <WishboneFrontViewSvg
        title="フロント DWB"
        coords={{
          ...baseDwbCoords,
          carTopFront: [0.38, 0.17, 0.13],
          carTopRear: [0.38, 0.17, -0.13],
        }}
      />
    );
    expect(screen.getByTestId('wishbone-rc-diagram-value').textContent).toMatch(/^地面下 \d+ mm（図の下）$/);
    expect(screen.getByTestId('wishbone-front-view-svg').textContent).not.toContain('▼ 画面外');
    expect(screen.getByTestId('wishbone-front-view-svg').textContent).not.toContain('(-');
    expect(screen.getByTestId('wishbone-rc-label-group').getAttribute('data-rc-placement')).toBe('bottom-right');
    expect(screen.getByTestId('wishbone-front-view-svg').getAttribute('aria-label')).toContain('瞬間中心は図の右外');

    rerender(
      <WishboneFrontViewSvg
        title="フロント DWB"
        coords={{
          carTopFront: [0.22, 0.22, 0.1],
          carTopRear: [0.22, 0.22, -0.1],
          carBottomFront: [0.22, 0.02, 0.1],
          carBottomRear: [0.22, 0.02, -0.1],
          tyreTop: [0.05, -0.1, 0],
          tyreBottom: [0.05, -0.3, 0],
          trackM: 1.22,
          tyreRadiusM: 0.228,
        }}
      />
    );
    expect(screen.getByTestId('wishbone-rc-diagram-value').textContent).toMatch(/^地上 \d+ mm（図の上）$/);
    expect(screen.getByTestId('wishbone-front-view-svg').textContent).not.toContain('▲ 画面外');
    expect(screen.getByTestId('wishbone-rc-label-group').getAttribute('data-rc-placement')).toBe('bottom-left');
  });

  it('DWB SVG: shows parallel label for near-parallel arms and handles degenerate zero-length arms as uncomputable', () => {
    const { rerender } = render(
      <WishboneFrontViewSvg
        title="フロント DWB"
        coords={{
          ...baseDwbCoords,
          carBottomFront: [0.355, -0.2157, 0.14],
          carBottomRear: [0.355, -0.2157, -0.14],
        }}
      />
    );
    expect(screen.getByTestId('wishbone-parallel-label').textContent).toBe('上下アーム平行（瞬間中心 ∞）');
    expect(screen.queryByTestId('wishbone-ic-offscreen-label')).toBeNull();
    expect(screen.getByTestId('wishbone-rc-diagram-value').textContent).toBe('地面下 203 mm（図の下）');
    expect(screen.getByTestId('wishbone-front-view-svg').getAttribute('aria-label')).toContain('上下アーム平行');

    rerender(
      <WishboneFrontViewSvg
        title="フロント DWB"
        coords={{
          ...baseDwbCoords,
          carTopFront: [0.05, 0.085, 0.13],
          carTopRear: [0.05, 0.085, -0.13],
        }}
      />
    );
    expect(screen.queryByTestId('wishbone-parallel-label')).toBeNull();
    expect(screen.getByTestId('wishbone-rc-diagram-value').textContent).toBe('算出不可');
  });

  it('DWB SVG: places below-ground RC at bottom-right with stroke halo, aligns rounding boundary, and keeps bottom off-screen arrow clear of RC label', () => {
    const { rerender } = render(
      <WishboneFrontViewSvg
        title="フロント DWB"
        coords={{
          ...baseDwbCoords,
          carBottomRear: [0.355, -0.2157, -0.14],
        }}
      />
    );
    expect(screen.getByTestId('wishbone-rc-height').textContent).toBe('RC: 地面下 80 mm');
    expect(screen.getByTestId('wishbone-rc-diagram-value').textContent).toBe('地面下 80 mm');
    expect(screen.getByTestId('wishbone-rc-label-group').getAttribute('data-rc-placement')).toBe('bottom-right');
    expect(screen.getByTestId('wishbone-rc-diagram-value').getAttribute('paint-order')).toBe('stroke');

    // Rounding boundary (-0.3 mm rounds to "地上 0 mm" -> bottom-left)
    rerender(
      <WishboneFrontViewSvg
        title="フロント DWB"
        coords={{
          carTopFront: [0.4, 0.0998, 0.1],
          carTopRear: [0.4, 0.0998, -0.1],
          carBottomFront: [0.4, -0.1002, 0.1],
          carBottomRear: [0.4, -0.1002, -0.1],
          tyreTop: [0.05, 0.1, 0],
          tyreBottom: [0.05, -0.1, 0],
          trackM: 1.2,
          tyreRadiusM: 0.23,
        }}
      />
    );
    expect(screen.getByTestId('wishbone-rc-diagram-value').textContent).toBe('地上 0 mm');
    expect(screen.getByTestId('wishbone-rc-label-group').getAttribute('data-rc-placement')).toBe('bottom-left');

    // Bottom off-screen IC arrow colliding with long estimated bottom-right RC label lifts above RC label
    rerender(
      <WishboneFrontViewSvg
        title="フロント DWB"
        coords={{
          carTopFront: [0.22, -0.02, 0.1],
          carTopRear: [0.22, -0.02, -0.1],
          carBottomFront: [0.22, -0.14, 0.1],
          carBottomRear: [0.22, -0.14, -0.1],
          tyreTop: [0.05, 0.18, 0],
          tyreBottom: [0.05, 0.03, 0],
        }}
      />
    );
    const arrow = screen.getByTestId('wishbone-ic-offscreen-arrow');
    expect(Number(arrow.getAttribute('y'))).toBeLessThan(215);
  });

  it('resets scroll on direct tab clicks and keyboard navigation, ignores active tab re-click, and handles ReviewExportTab jump scrolling and missing-target fallback', async () => {
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      const preset = await createPresetDataset();
      render(<App initialDataset={preset} persistenceOptions={makeIsolatedPersistOpts('tab-scroll')} />);

      // First direct tab click (body -> review)
      fireEvent.click(screen.getByRole('tab', { name: /確認・書き出し/ }));
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      expect(scrollSpy).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });

      // Second direct tab click (review -> suspension)
      scrollSpy.mockClear();
      const suspTab = screen.getByRole('tab', { name: /サスペンション/ });
      fireEvent.click(suspTab);
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      expect(scrollSpy).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });

      // Re-clicking already active tab must NOT trigger unnecessary scrollTo
      scrollSpy.mockClear();
      fireEvent.click(suspTab);
      expect(scrollSpy).not.toHaveBeenCalled();

      // Keyboard navigation (ArrowRight: suspension -> powertrain) resets scroll
      fireEvent.keyDown(suspTab, { key: 'ArrowRight' });
      expect(scrollSpy).toHaveBeenCalledTimes(1);
      expect(scrollSpy).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });

      // Trigger a blocking error on GEAR_R (+1.0), go to ReviewExportTab, and click 該当項目へ移動
      const gearRInput = screen.getByLabelText('リバースギア比 (GEAR_R)') as HTMLInputElement;
      fireEvent.change(gearRInput, { target: { value: '1.0' } });
      fireEvent.blur(gearRInput);
      fireEvent.click(screen.getByRole('tab', { name: /確認・書き出し/ }));

      scrollSpy.mockClear();
      fireEvent.click(screen.getByRole('button', { name: '該当項目へ移動' }));
      const focusedGearR = screen.getByLabelText('リバースギア比 (GEAR_R)') as HTMLInputElement;
      await waitFor(() => {
        expect(document.activeElement).toBe(focusedGearR);
      });
      // When target element exists, handleJumpToIssue scrolls to element and MUST NOT call window.scrollTo(0)
      expect(scrollSpy).not.toHaveBeenCalled();

      // When target element cannot be found on jump, fallback scrolls to top
      fireEvent.click(screen.getByRole('tab', { name: /確認・書き出し/ }));
      scrollSpy.mockClear();
      const qsSpy = vi.spyOn(document, 'querySelector').mockReturnValueOnce(null);
      try {
        fireEvent.click(screen.getByRole('button', { name: '該当項目へ移動' }));
        await waitFor(() => {
          expect(scrollSpy).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
        });
      } finally {
        qsSpy.mockRestore();
      }
    } finally {
      scrollSpy.mockRestore();
    }
  });

  it('displays dynamic gear key (GEAR_2) in PowertrainTab & ReviewExportTab errors and keeps TabNav label/badge nowrap', async () => {
    const preset = await createPresetDataset();
    render(<App initialDataset={preset} persistenceOptions={makeIsolatedPersistOpts('gear-tabnav')} />);

    fireEvent.click(screen.getByRole('tab', { name: /パワー・駆動系/ }));
    const gear2Input = screen.getByLabelText('2 速ギア比') as HTMLInputElement;
    fireEvent.change(gear2Input, { target: { value: '-2.5' } });
    fireEvent.blur(gear2Input);

    const gear2Field = gear2Input.closest('[data-param-id="dt.gear_n"]') as HTMLElement;
    expect(gear2Field.textContent).toContain('2 速ギア比 (GEAR_2)');
    expect(gear2Field.textContent).not.toContain('GEAR_1');

    const reviewTab = screen.getByRole('tab', { name: /確認・書き出し/ });
    const tabLabelSpan = within(reviewTab).getByText('5. 確認・書き出し');
    const errBadgeSpan = within(reviewTab).getByText('エラー 1');
    expect(tabLabelSpan.className).toContain('whitespace-nowrap');
    expect(errBadgeSpan.className).toContain('whitespace-nowrap');

    fireEvent.click(reviewTab);
    expect(screen.getByRole('alert').textContent).toContain('2 速ギア比 (GEAR_2)');
    expect(screen.getByRole('alert').textContent).not.toContain('GEAR_1');
  });

  it('shows "—" for out-of-range helper hints (tyre diameter, brake rear share, CG rear share) and wraps long snapshot text', async () => {
    const preset = await createPresetDataset();
    render(<App initialDataset={preset} persistenceOptions={makeIsolatedPersistOpts('hints-snap')} />);

    // BodyTab: CG_LOCATION = -10 -> リア側配分: —
    const cgInput = screen.getByLabelText('前後重量配分（フロント側 %）') as HTMLInputElement;
    fireEvent.change(cgInput, { target: { value: '-10' } });
    fireEvent.blur(cgInput);
    const cgField = cgInput.closest('[data-param-id="susp.cg_location"]') as HTMLElement;
    expect(cgField.textContent).toContain('リア側配分: —');
    expect(cgField.textContent).not.toContain('110.0%');

    // TyreBrakeTab: front radius = -100 -> タイヤ外径: —, brake front share = -100 / 150 -> リア側ブレーキ配分: —
    fireEvent.click(screen.getByRole('tab', { name: /タイヤ・ブレーキ/ }));
    const fRadiusInput = screen.getByLabelText('フロントタイヤ タイヤ半径（外径 = 2×半径）') as HTMLInputElement;
    fireEvent.change(fRadiusInput, { target: { value: '-100' } });
    fireEvent.blur(fRadiusInput);
    const fRadiusField = fRadiusInput.closest('[data-param-id="tyre.f_radius"]') as HTMLElement;
    expect(fRadiusField.textContent).toContain('タイヤ外径: —');
    expect(fRadiusField.textContent).not.toContain('-200.0 mm');

    const brkShareInput = screen.getByLabelText('ブレーキ前後配分（フロント側 %）') as HTMLInputElement;
    fireEvent.change(brkShareInput, { target: { value: '-100' } });
    fireEvent.blur(brkShareInput);
    const brkShareField = brkShareInput.closest('[data-param-id="brk.front_share"]') as HTMLElement;
    expect(brkShareField.textContent).toContain('リア側ブレーキ配分: —');
    expect(brkShareField.textContent).not.toContain('200.0%');

    fireEvent.change(brkShareInput, { target: { value: '150' } });
    fireEvent.blur(brkShareInput);
    expect(brkShareField.textContent).toContain('リア側ブレーキ配分: —');
    expect(brkShareField.textContent).not.toContain('-50.0%');

    // SnapshotModal: 100-char spaceless name & memo wrap with [overflow-wrap:anywhere]
    const longName = 'A'.repeat(100);
    const longMemo = 'B'.repeat(120);
    fireEvent.click(screen.getByRole('button', { name: /スナップショット/ }));
    fireEvent.change(screen.getByPlaceholderText(/スナップショット名/), { target: { value: longName } });
    fireEvent.change(screen.getByPlaceholderText(/メモ（任意）/), { target: { value: longMemo } });
    fireEvent.click(screen.getByRole('button', { name: 'スナップショットを保存' }));

    const savedNameEl = await screen.findByText(longName);
    const savedMemoEl = screen.getByText(longMemo);
    expect(savedNameEl.className).toContain('[overflow-wrap:anywhere]');
    expect(savedMemoEl.className).toContain('[overflow-wrap:anywhere]');
  });

  it('recovers ErrorBoundary on retry, guards SnapshotModal IME Escape & sibling ConfirmModal, resets LutPasteModal, and locks ImportDropZone while loading', async () => {
    // 1. ErrorBoundary recovery
    let shouldThrow = true;
    const MaybeThrow = () => {
      if (shouldThrow) throw new Error('boom-render');
      return <div>recovered-ok</div>;
    };
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { unmount } = render(
        <ErrorBoundary>
          <MaybeThrow />
        </ErrorBoundary>
      );
      expect(screen.getByRole('alert').textContent).toContain('boom-render');
      shouldThrow = false;
      fireEvent.click(screen.getByRole('button', { name: '再試行' }));
      expect(screen.getByText('recovered-ok')).toBeTruthy();
      unmount();
    } finally {
      errSpy.mockRestore();
    }

    // 2. LutPasteModal reset + max paste check + aria-label
    const { rerender, unmount: unmountLut } = render(
      <LutPasteModal open={true} baseHash="hash-a" onClose={() => {}} onApply={() => {}} />
    );
    const textarea = screen.getByRole('textbox', { name: /トルクカーブ/ });
    fireEvent.change(textarea, { target: { value: '1'.repeat(200_001) } });
    expect(screen.getByRole('alert').textContent).toContain('上限');
    rerender(<LutPasteModal open={true} baseHash="hash-b" onClose={() => {}} onApply={() => {}} />);
    expect((screen.getByRole('textbox', { name: /トルクカーブ/ }) as HTMLTextAreaElement).value).toBe('');
    unmountLut();

    // 3. SnapshotModal IME Escape + un-nested ConfirmModal + ImportDropZone in-flight lock
    const preset = await createPresetDataset();
    render(<App initialDataset={preset} persistenceOptions={makeIsolatedPersistOpts('planc-ui')} />);

    fireEvent.click(screen.getByRole('button', { name: 'スナップショット' }));
    const snapDialog = screen.getByRole('dialog');

    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    expect(screen.getByRole('dialog')).toBe(snapDialog);
    fireEvent.keyDown(document, { key: 'Escape', keyCode: 229 });
    expect(screen.getByRole('dialog')).toBe(snapDialog);

    fireEvent.change(screen.getByPlaceholderText(/スナップショット名/), { target: { value: 'PlanCSnap' } });
    fireEvent.click(screen.getByRole('button', { name: 'スナップショットを保存' }));
    fireEvent.click(await screen.findByRole('button', { name: 'PlanCSnap を削除' }));

    const dialogs = screen.getAllByRole('dialog');
    expect(dialogs).toHaveLength(2);
    expect(dialogs[0].contains(dialogs[1])).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
    fireEvent.click(within(snapDialog).getByRole('button', { name: '閉じる' }));

    // 4. ImportDropZone locks close buttons and Escape while ZIP load is in flight
    fireEvent.click(screen.getByRole('button', { name: '車両データ読込' }));
    const importDialog = screen.getByRole('dialog');
    let resolveArr!: (buf: ArrayBuffer) => void;
    const deferredBuf = new Promise<ArrayBuffer>((res) => {
      resolveArr = res;
    });
    const fakeZipFile = new File([new Uint8Array([0x50, 0x4b, 0x05, 0x06])], 'slow.zip', {
      type: 'application/zip',
    });
    Object.defineProperty(fakeZipFile, 'arrayBuffer', {
      value: () => deferredBuf,
    });
    Object.defineProperty(fakeZipFile, 'slice', {
      value: () => ({ arrayBuffer: () => deferredBuf }),
    });

    const zipInput = screen.getByTestId('zip-file-input');
    fireEvent.change(zipInput, { target: { files: [fakeZipFile] } });

    await waitFor(() => {
      const closeButtons = within(importDialog).getAllByRole('button', { name: '閉じる' }) as HTMLButtonElement[];
      expect(closeButtons.every((b) => b.disabled)).toBe(true);
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBe(importDialog);

    resolveArr(new ArrayBuffer(0));
    await waitFor(() => {
      const closeButtons = within(importDialog).getAllByRole('button', { name: '閉じる' }) as HTMLButtonElement[];
      expect(closeButtons.every((b) => !b.disabled)).toBe(true);
    });
  });
});
