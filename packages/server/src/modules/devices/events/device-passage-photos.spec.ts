import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { acsCfgUpdate } from './device-passage-photos';

// AcsCfg as the live terminal answered it on step 85: every picture field off.
const RECON = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');
const acsCfg = () => JSON.parse(readFileSync(join(RECON, 'acs/acsCfg.json'), 'utf8')) as { AcsCfg: Record<string, unknown> };

describe('выгрузка кадров на терминале (AcsCfg)', () => {
  it('включить на заводском терминале — весь объект обратно, uploadVerificationPic и saveVerificationPic включены', () => {
    const update = acsCfgUpdate(acsCfg(), true);
    expect(update.kind).toBe('update');
    const sent = JSON.parse((update as { body: string }).body) as { AcsCfg: Record<string, unknown> };
    expect(sent.AcsCfg).toEqual({ ...acsCfg().AcsCfg, uploadVerificationPic: true, saveVerificationPic: true });
  });

  it('уже как нужно — ничего не пишется', () => {
    const on = { AcsCfg: { ...acsCfg().AcsCfg, uploadVerificationPic: true, saveVerificationPic: true } };
    expect(acsCfgUpdate(on, true)).toEqual({ kind: 'same' });
    expect(acsCfgUpdate(acsCfg(), false)).toEqual({ kind: 'same' });
  });

  it('выключить — оба поля выключаются; снимки «по привязке» и зарегистрированные фото не наши и не трогаются', () => {
    const on = { AcsCfg: { ...acsCfg().AcsCfg, uploadVerificationPic: true, saveVerificationPic: true, saveCapPic: true, saveFacePic: true } };
    const update = acsCfgUpdate(on, false);
    const sent = JSON.parse((update as { body: string }).body) as { AcsCfg: Record<string, unknown> };
    expect(sent.AcsCfg).toMatchObject({ uploadVerificationPic: false, saveVerificationPic: false, saveCapPic: true, saveFacePic: true });
  });

  it('включена только одна из двух — дописывается вторая', () => {
    const half = { AcsCfg: { ...acsCfg().AcsCfg, uploadVerificationPic: true } };
    expect(acsCfgUpdate(half, true).kind).toBe('update');
  });

  it('прошивка без uploadVerificationPic — не поддерживается, ничего не пишется', () => {
    const { uploadVerificationPic: _, ...without } = acsCfg().AcsCfg;
    expect(acsCfgUpdate({ AcsCfg: without }, true)).toEqual({ kind: 'unsupported' });
    expect(acsCfgUpdate({ statusCode: 4 }, true)).toEqual({ kind: 'unsupported' });
    expect(acsCfgUpdate(null, true)).toEqual({ kind: 'unsupported' });
  });
});
