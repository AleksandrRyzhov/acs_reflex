import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { acsCfgUpdate, keepsPassagePhoto } from './device-passage-photos';

// AcsCfg as the live terminal answered it on step 85: every picture field off.
const RECON = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');
const acsCfg = () => JSON.parse(readFileSync(join(RECON, 'acs/acsCfg.json'), 'utf8')) as { AcsCfg: Record<string, unknown> };

// 5/0x4b — проход по лицу, 5/0x4c — лицо не прошло проверку, 5/0x68 — не подтверждено, что перед терминалом человек.
const FACE_PASS = [5, 0x4b] as const;
const FACE_DENIED = [5, 0x4c] as const;
const LIVENESS_DENIED = [5, 0x68] as const;

describe('какие кадры хранятся', () => {
  it('none — никакие', () => {
    expect(keepsPassagePhoto('none', ...FACE_PASS)).toBe(false);
    expect(keepsPassagePhoto('none', ...FACE_DENIED)).toBe(false);
  });

  it('denied (по умолчанию) — только отказы по каталогу', () => {
    expect(keepsPassagePhoto('denied', ...FACE_DENIED)).toBe(true);
    expect(keepsPassagePhoto('denied', ...LIVENESS_DENIED)).toBe(true);
    expect(keepsPassagePhoto('denied', ...FACE_PASS)).toBe(false);
  });

  it('all — все, у которых терминал снял кадр', () => {
    expect(keepsPassagePhoto('all', ...FACE_PASS)).toBe(true);
    expect(keepsPassagePhoto('all', ...FACE_DENIED)).toBe(true);
  });
});

describe('выгрузка кадров на терминале (AcsCfg)', () => {
  it('режим с кадрами на заводском терминале — весь объект обратно, uploadVerificationPic и saveVerificationPic включены', () => {
    const update = acsCfgUpdate(acsCfg(), 'denied');
    expect(update.kind).toBe('update');
    const sent = JSON.parse((update as { body: string }).body) as { AcsCfg: Record<string, unknown> };
    expect(sent.AcsCfg).toEqual({ ...acsCfg().AcsCfg, uploadVerificationPic: true, saveVerificationPic: true });
  });

  it('уже как нужно — ничего не пишется', () => {
    const on = { AcsCfg: { ...acsCfg().AcsCfg, uploadVerificationPic: true, saveVerificationPic: true } };
    expect(acsCfgUpdate(on, 'all')).toEqual({ kind: 'same' });
    expect(acsCfgUpdate(acsCfg(), 'none')).toEqual({ kind: 'same' });
  });

  it('none — оба поля выключаются; снимки «по привязке» (saveCapPic) не наши и не трогаются', () => {
    const on = { AcsCfg: { ...acsCfg().AcsCfg, uploadVerificationPic: true, saveVerificationPic: true, saveCapPic: true } };
    const update = acsCfgUpdate(on, 'none');
    const sent = JSON.parse((update as { body: string }).body) as { AcsCfg: Record<string, unknown> };
    expect(sent.AcsCfg).toMatchObject({ uploadVerificationPic: false, saveVerificationPic: false, saveCapPic: true });
  });

  it('включена только одна из двух — дописывается вторая', () => {
    const half = { AcsCfg: { ...acsCfg().AcsCfg, uploadVerificationPic: true } };
    expect(acsCfgUpdate(half, 'denied').kind).toBe('update');
  });

  it('прошивка без uploadVerificationPic — не поддерживается, ничего не пишется', () => {
    const { uploadVerificationPic: _, ...without } = acsCfg().AcsCfg;
    expect(acsCfgUpdate({ AcsCfg: without }, 'denied')).toEqual({ kind: 'unsupported' });
    expect(acsCfgUpdate({ statusCode: 4 }, 'denied')).toEqual({ kind: 'unsupported' });
    expect(acsCfgUpdate(null, 'denied')).toEqual({ kind: 'unsupported' });
  });
});
