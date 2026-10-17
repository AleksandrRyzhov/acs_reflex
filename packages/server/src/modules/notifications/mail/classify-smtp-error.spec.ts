import { describe, expect, it } from 'bun:test';
import { classifySmtpError, type SmtpErrorLike } from './classify-smtp-error';

/** Ошибка, как её отдаёт nodemailer: код, код ответа, команда, ответ сервера. */
function smtp(fields: SmtpErrorLike): SmtpErrorLike {
  return { message: 'Message failed', ...fields };
}

describe('classifySmtpError — таблицы шагов 169 (п. 5) и 186', () => {
  it('сеть, DNS, обрыв, таймаут — channelUnavailable', () => {
    expect(classifySmtpError(smtp({ code: 'ESOCKET', command: 'CONN', message: 'connect ECONNREFUSED 10.0.0.5:587' }))).toMatchObject({
      kind: 'channelUnavailable',
      code: 'network',
    });
    expect(classifySmtpError(smtp({ code: 'ECONNECTION', command: 'CONN' }))).toMatchObject({ kind: 'channelUnavailable', code: 'network' });
    expect(classifySmtpError(smtp({ code: 'EDNS', command: 'CONN' }))).toMatchObject({ kind: 'channelUnavailable', code: 'network' });
    expect(classifySmtpError(smtp({ code: 'ESOCKET', command: 'DATA', message: 'Connection closed' }))).toMatchObject({
      kind: 'channelUnavailable',
    });
    expect(classifySmtpError(smtp({ code: 'ETIMEDOUT', command: 'CONN' }))).toMatchObject({ kind: 'channelUnavailable', code: 'timeout' });
  });

  it('421 и отказ входа → channelUnavailable', () => {
    expect(classifySmtpError(smtp({ code: 'EENVELOPE', responseCode: 421, command: 'RCPT TO' }))).toMatchObject({
      kind: 'channelUnavailable',
      code: '421',
    });
    expect(classifySmtpError(smtp({ code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' }))).toMatchObject({
      kind: 'channelUnavailable',
      code: '535',
    });
    expect(classifySmtpError(smtp({ code: 'EAUTH', command: 'API' }))).toMatchObject({ kind: 'channelUnavailable', code: 'auth' });
  });

  it('452 → temporary', () => {
    expect(classifySmtpError(smtp({ code: 'EENVELOPE', responseCode: 452, command: 'RCPT TO' }))).toMatchObject({
      kind: 'temporary',
      code: '452',
    });
  });

  it('450, 451 и прочие 4xx — temporary', () => {
    for (const responseCode of [450, 451, 471]) {
      expect(classifySmtpError(smtp({ code: 'EENVELOPE', responseCode, command: 'RCPT TO' }))).toMatchObject({
        kind: 'temporary',
        code: String(responseCode),
      });
    }
    expect(classifySmtpError(smtp({ code: 'EMESSAGE', responseCode: 451, command: 'DATA' }))).toMatchObject({ kind: 'temporary' });
  });

  it('535, 534, 530 (вход) — channelUnavailable', () => {
    for (const responseCode of [535, 534, 530]) {
      expect(classifySmtpError(smtp({ code: 'EAUTH', responseCode, command: 'AUTH PLAIN' }))).toMatchObject({
        kind: 'channelUnavailable',
        code: String(responseCode),
      });
    }
    // 530 «нужен вход» на MAIL FROM — тоже вход.
    expect(classifySmtpError(smtp({ code: 'EENVELOPE', responseCode: 530, command: 'MAIL FROM' }))).toMatchObject({
      kind: 'channelUnavailable',
    });
    // Сервер не объявил AUTH, а логин задан — ответа нет, но это вход.
    expect(classifySmtpError(smtp({ code: 'EAUTH', command: 'API' }))).toMatchObject({ kind: 'channelUnavailable', code: 'auth' });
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

  it('сертификат не принят — channelUnavailable с кодом certificate', () => {
    const error = classifySmtpError(smtp({ code: 'ESOCKET', command: 'CONN', message: 'self signed certificate in certificate chain' }));
    expect(error).toMatchObject({ kind: 'channelUnavailable', code: 'certificate' });
  });

  it('код для журнала — без текста ответа и адресов', () => {
    const error = classifySmtpError(
      smtp({ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO', response: '550 5.1.1 <ivanov@corp.ru>: Recipient address rejected' }),
    );
    expect(error.code).toBe('550');
    expect(error.message).not.toContain('ivanov');
  });
});
