import { describe, expect, it } from 'bun:test';
import {
  UI_MESSAGES,
  formatBitsPerSecond,
  formatBytes,
  formatDowntime,
  formatDurationApprox,
  insideFor,
  pluralizeMinutes,
} from './ui';

describe('formatDowntime', () => {
  it('два старших разряда, без нулевых', () => {
    expect(formatDowntime(40_000)).toBe('40 с');
    expect(formatDowntime(5 * 60_000)).toBe('5 мин');
    expect(formatDowntime(2 * 3_600_000 + 5 * 60_000 + 12_000)).toBe('2 ч 5 мин');
    expect(formatDowntime(3 * 86_400_000 + 4 * 3_600_000 + 60_000)).toBe('3 дня 4 ч');
    expect(formatDowntime(86_400_000)).toBe('1 день');
  });

  it('меньше секунды и отрицательное (часы сервера сдвинулись) — «0 с»', () => {
    expect(formatDowntime(300)).toBe('0 с');
    expect(formatDowntime(-5_000)).toBe('0 с');
  });
});

describe('formatDurationApprox — оценка «около …»', () => {
  it('секунды до минуты, дальше минуты и часы без секунд', () => {
    expect(formatDurationApprox(0)).toBe('0 с');
    expect(formatDurationApprox(45_000)).toBe('45 с');
    expect(formatDurationApprox(59_400)).toBe('59 с');
    expect(formatDurationApprox(60_000)).toBe('1 мин');
    expect(formatDurationApprox(90_000)).toBe('2 мин');
    expect(formatDurationApprox(5_000_000)).toBe('1 ч 23 мин');
    expect(formatDurationApprox(3_600_000)).toBe('1 ч');
    expect(formatDurationApprox(-5_000)).toBe('0 с');
  });
});

describe('принятие — склонение числа людей и оценка лиц', () => {
  const A = UI_MESSAGES.devices.adoption;

  it('0, 1, 2, 5 и 21: число, «он»/«они» и оценка лиц без «0 с»', () => {
    expect(A.keepOwnHint(1)).toContain('1 человек остаётся');
    expect(A.keepOwnHint(1)).toContain('он не сможет пройти');
    expect(A.keepOwnHint(2)).toContain('2 человека остаются');
    expect(A.keepOwnHint(2)).toContain('они не смогут пройти');
    expect(A.keepOwnHint(5)).toContain('5 человек остаются');
    expect(A.keepOwnHint(5)).toContain('они не смогут пройти');
    expect(A.keepOwnHint(11)).toContain('11 человек остаются');
    expect(A.keepOwnHint(21)).toContain('21 человек остаётся');
    expect(A.keepOwnHint(21)).toContain('они не смогут пройти');

    expect(A.clearHint(0)).toBe('Система запишет сотрудников этой двери.');
    expect(A.clearHint(1)).toContain('С терминала удалится 1 человек');
    expect(A.clearHint(1)).not.toContain('все');
    expect(A.clearHint(1)).toContain('около 1 с');
    expect(A.clearHint(2)).toContain('удалятся все 2 человека');
    expect(A.clearHint(5)).toContain('удалятся все 5 человек');
    expect(A.clearHint(21)).toContain('удалятся все 21 человек');
    expect(A.clearHint(21)).toContain('около 21 с');
    expect(A.clearHint(90)).toContain('около 2 мин');
  });
});

describe('insideFor — сколько человек на объекте', () => {
  it('соседние разряды, дни со склонением', () => {
    expect(insideFor(0)).toBe('меньше минуты');
    expect(insideFor(7)).toBe('7 мин');
    expect(insideFor(5 * 60 + 12)).toBe('5 ч 12 мин');
    expect(insideFor(3 * 60)).toBe('3 ч');
    expect(insideFor(1_440 + 5)).toBe('1 день');
    expect(insideFor(2 * 1_440 + 3 * 60 + 5)).toBe('2 дня 3 ч');
    expect(insideFor(5 * 1_440)).toBe('5 дней');
  });
});

describe('pluralizeMinutes — винительный падеж («на N минут»)', () => {
  it.each([
    [1, 'минуту'],
    [2, 'минуты'],
    [4, 'минуты'],
    [5, 'минут'],
    [11, 'минут'],
    [14, 'минут'],
    [21, 'минуту'],
    [22, 'минуты'],
    [112, 'минут'],
    [121, 'минуту'],
  ])('%d — %s', (count, word) => {
    expect(pluralizeMinutes(count)).toBe(word);
  });
});

describe('баннер расхождения часов (шаг 81)', () => {
  it('называет направление и число минут', () => {
    expect(UI_MESSAGES.serverClock.skewText(7, true)).toStartWith('Часы сервера спешат на 7 минут');
    expect(UI_MESSAGES.serverClock.skewText(21, false)).toStartWith('Часы сервера отстают на 21 минуту');
  });
});

describe('formatBytes / formatBitsPerSecond — мониторинг сервера', () => {
  it('объём — в двоичных единицах, меньше десяти — с десятыми', () => {
    expect(formatBytes(100)).toBe('100 Б');
    expect(formatBytes(512 * 1024 ** 2)).toBe('512 МБ');
    expect(formatBytes(3.7 * 1024 ** 3)).toBe('3,7 ГБ');
  });

  it('скорость — в десятичных, как у канала', () => {
    expect(formatBitsPerSecond(94_000_000)).toBe('94 Мбит/с');
    expect(formatBitsPerSecond(1_200)).toBe('1,2 кбит/с');
    expect(formatBitsPerSecond(0)).toBe('0 бит/с');
  });

  it('ядра склоняются', () => {
    expect(UI_MESSAGES.system.monitoring.cores(1)).toBe('1 ядро');
    expect(UI_MESSAGES.system.monitoring.cores(4)).toBe('4 ядра');
    expect(UI_MESSAGES.system.monitoring.cores(8)).toBe('8 ядер');
  });
});

describe('раздел «Рассылки» (шаг 161)', () => {
  it('где используется получатель — с числом и склонением; нигде — прочерк', () => {
    expect(UI_MESSAGES.notifications.recipientUsage(3, 1)).toBe('3 правила, 1 рассылка');
    expect(UI_MESSAGES.notifications.recipientUsage(5, 0)).toBe('5 правил');
    expect(UI_MESSAGES.notifications.recipientUsage(0, 2)).toBe('2 рассылки');
    expect(UI_MESSAGES.notifications.recipientUsage(0, 0)).toBe('—');
  });

  it('удаление называет, откуда получатель будет убран', () => {
    expect(UI_MESSAGES.notifications.recipients.confirmDeleteMessage('Директор', 1, 0)).toBe(
      'Получатель «Директор» будет удалён и убран из 1 правила.',
    );
    expect(UI_MESSAGES.notifications.recipients.confirmDeleteMessage('Директор', 3, 1)).toBe(
      'Получатель «Директор» будет удалён и убран из 3 правил и 1 рассылки.',
    );
  });

  it('обратный отсчёт ссылки — минуты:секунды, истёкшая — 0:00', () => {
    expect(UI_MESSAGES.notifications.linkExpiresIn(872)).toBe('14:32');
    expect(UI_MESSAGES.notifications.linkExpiresIn(5)).toBe('0:05');
    expect(UI_MESSAGES.notifications.linkExpiresIn(-3)).toBe('0:00');
  });
});

describe('UI_MESSAGES.intercom.numbers (шаг 212)', () => {
  const T = UI_MESSAGES.intercom.numbers;

  it('адресаты, терминалы и зоны склоняются', () => {
    expect(T.recipientsMore(1)).toBe('и ещё 1 адресат');
    expect(T.recipientsMore(2)).toBe('и ещё 2 адресата');
    expect(T.recipientsMore(5)).toBe('и ещё 5 адресатов');
    expect(T.recipientsMore(11)).toBe('и ещё 11 адресатов');
    expect(T.recipientsMore(21)).toBe('и ещё 21 адресат');
    expect(T.terminalsCount(1)).toBe('1 терминал');
    expect(T.terminalsCount(2)).toBe('2 терминала');
    expect(T.terminalsCount(5)).toBe('5 терминалов');
    expect(T.zonesCount(1)).toBe('1 зона');
    expect(T.zonesCount(2)).toBe('2 зоны');
    expect(T.zonesCount(5)).toBe('5 зон');
    expect(T.willReceive(0)).toBe('Номер получат 0 терминалов');
    expect(T.willReceive(1)).toBe('Номер получит 1 терминал');
    expect(T.willReceive(2)).toBe('Номер получат 2 терминала');
    expect(T.willReceive(5)).toBe('Номер получат 5 терминалов');
    expect(T.willReceive(21)).toBe('Номер получит 21 терминал');
    expect(T.originCounts(2, 1)).toBe('2 терминала, 1 зона');
    expect(T.originCounts(1, 0)).toBe('1 терминал');
    expect(T.originCounts(0, 2)).toBe('2 зоны');
    expect(T.confirmDeleteCenter({ title: '5 — Охрана', global: true, terminals: 1 })).toContain('у 1 терминала');
    expect(T.confirmDeleteCenter({ title: '5 — Охрана', global: false, terminals: 2 })).toContain('у 2 терминалов');
    expect(T.deviceCenterInherit('5 — Охрана')).toBe('Как у всех (5 — Охрана)');
    expect(T.deviceCenterInherit(null)).toBe('Как у всех (никуда)');
  });
});

describe('UI_MESSAGES.intercom.talkDuration (шаг 176)', () => {
  it('секунды, а с минуты — минуты и секунды двумя цифрами', () => {
    expect(UI_MESSAGES.intercom.talkDuration(0)).toBe('0 с');
    expect(UI_MESSAGES.intercom.talkDuration(45.4)).toBe('45 с');
    expect(UI_MESSAGES.intercom.talkDuration(65)).toBe('1 мин 05 с');
    expect(UI_MESSAGES.intercom.talkDuration(300)).toBe('5 мин 00 с');
    expect(UI_MESSAGES.intercom.talkDuration(-1)).toBe('0 с');
  });
});
