import { describe, expect, it } from 'bun:test';
import { UI_MESSAGES } from '../messages/ui';
import { FACE_REJECT_REASONS, faceRejectReasonOf } from './persona-photo';

describe('faceRejectReasonOf — код отказа терминала → причина для оператора', () => {
  it('разведка шага 85 (В10): SubpicAnalysisModelingError — на фото нет лица', () => {
    expect(faceRejectReasonOf('SubpicAnalysisModelingError')).toBe('noFace');
  });

  it.each([
    ['noFaceInPicture', 'noFace'],
    ['poorFaceQuality', 'poorQuality'],
    ['detectionUndersSize', 'poorQuality'],
    ['pictureDecodingFailed', 'unreadable'],
    ['fileSizeExceedError', 'tooLarge'],
  ] as const)('%s → %s', (code, reason) => {
    expect(faceRejectReasonOf(code)).toBe(reason);
  });

  it('незнакомый код, его отсутствие и имя свойства Object — other', () => {
    expect(faceRejectReasonOf('badJsonContent')).toBe('other');
    expect(faceRejectReasonOf(null)).toBe('other');
    expect(faceRejectReasonOf(undefined)).toBe('other');
    expect(faceRejectReasonOf('constructor')).toBe('other');
    expect(faceRejectReasonOf('toString')).toBe('other');
  });

  it('у каждой причины есть текст и совет — сервер подставляет текст в ошибку и событие', () => {
    for (const reason of FACE_REJECT_REASONS) {
      expect(UI_MESSAGES.photoCheck.reasons[reason]).toMatch(/^[а-яё]/);
      expect(UI_MESSAGES.photoCheck.advice[reason].length).toBeGreaterThan(0);
    }
  });

  it('сводное уведомление склоняет «сотрудник» в родительном падеже', () => {
    expect(UI_MESSAGES.photoCheck.noticeManyMessage(1)).toContain('у 1 сотрудника');
    expect(UI_MESSAGES.photoCheck.noticeManyMessage(11)).toContain('у 11 сотрудников');
    expect(UI_MESSAGES.photoCheck.noticeManyMessage(21)).toContain('у 21 сотрудника');
    expect(UI_MESSAGES.photoCheck.noticeManyMessage(5)).toContain('у 5 сотрудников');
  });
});
