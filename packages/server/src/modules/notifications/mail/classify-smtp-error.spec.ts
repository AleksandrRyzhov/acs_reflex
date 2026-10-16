import { describe, expect, it } from 'bun:test';
import { classifySmtpError, type SmtpErrorLike } from './classify-smtp-error';

/** Ошибка, как её отдаёт nodemailer: код, код ответа, команда, ответ сервера. */
function smtp(fields: SmtpErrorLike): SmtpErrorLike {
  return { message: 'Message failed', ...fields };
}

describe('classifySmtpError — таблица шага 169, п. 5', () => {
  it('сеть, таймаут — temporary', () => {
    expect(classifySmtpError(smtp({ code: 'ESOCKET', command: 'CONN', message: 'connect ECONNREFUSED 10.0.0.5:587' }))).toMatchObject({
      kind: 'temporary',
      code: 'network',
    });
    expect(classifySmtpError(smtp({ code: 'ECONNECTION', command: 'CONN' }))).toMatchObject({ kind: 'temporary', code: 'network' });
    expect(classifySmtpError(smtp({ code: 'EDNS', command: 'CONN' }))).toMatchObject({ kind: 'temporary', code: 'network' });
    expect(classifySmtpError(smtp({ code: 'ETIMEDOUT', command: 'CONN' }))).toMatchObject({ kind: 'temporary', code: 'timeout' });
  });

  it('421, 450, 451, 452 — temporary', () => {
    for (const responseCode of [421, 450, 451, 452]) {
      expect(classifySmtpError(smtp({ code: 'EENVELOPE', responseCode, command: 'RCPT TO' }))).toMatchObject({
        kind: 'temporary',
        code: String(responseCode),
      });
    }
    expect(classifySmtpError(smtp({ code: 'EMESSAGE', responseCode: 451, command: 'DATA' }))).toMatchObject({ kind: 'temporary' });
  });

  it('535, 534, 530 (вход) — channelDown', () => {
    for (const responseCode of [535, 534, 530]) {
      expect(classifySmtpError(smtp({ code: 'EAUTH', responseCode, command: 'AUTH PLAIN' }))).toMatchObject({
        kind: 'channelDown',
        code: String(responseCode),
      });
    }
    // 530 «нужен вход» на MAIL FROM — тоже вход.
    expect(classifySmtpError(smtp({ code: 'EENVELOPE', responseCode: 530, command: 'MAIL FROM' }))).toMatchObject({
      kind: 'channelDown',
    });
    // Сервер не объявил AUTH, а логин задан — ответа нет, но это вход.
    expect(classifySmtpError(smtp({ code: 'EAUTH', command: 'API' }))).toMatchObject({ kind: 'channelDown', code: 'auth' });
  });

  it('550, 551, 553 и «user unknown» в 5xx на RCPT TO — recipientGone(blocked)', () => {
    for (const responseCode of [550, 551, 553]) {
      const error = classifySmtpError(smtp({ code: 'EENVELOPE', responseCode, command: 'RCPT TO' }));
      expect(error).toMatchObject({ kind: 'recipientGone', goneStatus: 'blocked', code: String(responseCode) });
    }
    const unknown = classifySmtpError(
      smtp({ code: 'EENVELOPE', responseCode: 554, command: 'RCPT TO', response: '554 5.7.1 <a@b.ru>: User unknown' }),
    );
    expect(unknown).toMatchObject({ kind: 'recipientGone', goneStatus: 'blocked', code: '554' });
    // Те же коды не на адрес получателя — не потеря получателя: отправитель или письмо не приняты.
    expect(classifySmtpError(smtp({ code: 'EENVELOPE', responseCode: 553, command: 'MAIL FROM' }))).toMatchObject({
      kind: 'rejected',
      code: '553',
    });
    expect(classifySmtpError(smtp({ code: 'EMESSAGE', responseCode: 550, command: 'DATA' }))).toMatchObject({ kind: 'rejected' });
  });

  it('552 (слишком большое письмо) — rejected', () => {
    expect(classifySmtpError(smtp({ code: 'EMESSAGE', responseCode: 552, command: 'DATA' }))).toMatchObject({
      kind: 'rejected',
      code: '552',
    });
  });

  it('прочие 5xx — rejected', () => {
    for (const responseCode of [500, 554, 571]) {
      expect(classifySmtpError(smtp({ code: 'EMESSAGE', responseCode, command: 'DATA' }))).toMatchObject({
        kind: 'rejected',
        code: String(responseCode),
      });
    }
  });

  it('сертификат не принят — channelDown с кодом certificate', () => {
    const error = classifySmtpError(smtp({ code: 'ESOCKET', command: 'CONN', message: 'self signed certificate in certificate chain' }));
    expect(error).toMatchObject({ kind: 'channelDown', code: 'certificate' });
  });

  it('код для журнала — без текста ответа и адресов', () => {
    const error = classifySmtpError(
      smtp({ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO', response: '550 5.1.1 <ivanov@corp.ru>: Recipient address rejected' }),
    );
    expect(error.code).toBe('550');
    expect(error.message).not.toContain('ivanov');
  });
});
