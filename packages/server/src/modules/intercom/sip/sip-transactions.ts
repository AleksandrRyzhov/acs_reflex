import { randomBytes } from 'node:crypto';
import type { SipClock, SipTimer } from './sip-clock';
import {
  buildSipRequest,
  buildSipResponse,
  headerValue,
  viaBranch,
  type SipHeader,
  type SipMessage,
  type SipPeer,
} from './sip-message';

/**
 * Серверные транзакции RFC 3261 §17.2 и клиентский BYE (не-INVITE, таймеры E/F).
 * T1 = 500 мс, T2 = 4 с. Таймер G удваивается до T2, H и F и J — 32 с.
 */

const T1_MS = 500;
const T2_MS = 4000;
const TIMER_H_MS = 32_000;
const TIMER_F_MS = 32_000;
const TIMER_J_MS = 32_000;

export class InviteTransaction {
  readonly toTag = randomBytes(4).toString('hex');
  lastResponse = '';
  finalCode: number | null = null;
  acked = false;
  private interval = T1_MS;
  private timerG: SipTimer | null = null;
  private timerH: SipTimer | null = null;
  private ackListener: (() => void) | null = null;
  private cancelListener: (() => void) | null = null;
  private timeoutListener: (() => void) | null = null;

  constructor(
    readonly message: SipMessage,
    readonly from: SipPeer,
    private readonly layer: SipTransactions,
  ) {}

  respond(code: number, extra: readonly SipHeader[] = [], body = ''): void {
    this.lastResponse = buildSipResponse({
      request: this.message,
      code,
      toTag: code === 100 ? null : this.toTag,
      peer: this.from,
      extra,
      body,
    });
    if (code >= 200) this.finalCode = code;
    this.layer.send(this.lastResponse, this.from);
    if (code >= 200) this.armFinal();
  }

  onAck(listener: () => void): void {
    this.ackListener = listener;
  }

  onCancel(listener: () => void): void {
    this.cancelListener = listener;
  }

  onTimeout(listener: () => void): void {
    this.timeoutListener = listener;
  }

  receiveAck(): void {
    if (this.acked) return;
    this.acked = true;
    this.stopRetransmit();
    this.ackListener?.();
  }

  receiveCancel(): void {
    this.cancelListener?.();
  }

  stopRetransmit(): void {
    this.timerG?.cancel();
    this.timerG = null;
    this.timerH?.cancel();
    this.timerH = null;
  }

  private armFinal(): void {
    this.timerG?.cancel();
    this.interval = T1_MS;
    const armG = (): void => {
      this.timerG = this.layer.clock.delay(this.interval, () => {
        if (this.acked) return;
        this.layer.send(this.lastResponse, this.from);
        this.interval = Math.min(this.interval * 2, T2_MS);
        armG();
      });
    };
    armG();
    if (this.timerH) return;
    this.timerH = this.layer.clock.delay(TIMER_H_MS, () => {
      if (this.acked) return;
      this.stopRetransmit();
      this.timeoutListener?.();
    });
    // 32 с после финального ответа: повторы INVITE ещё ловим, потом транзакцию забываем.
    this.layer.retain(this);
  }
}

export class NonInviteTransaction {
  readonly toTag = randomBytes(4).toString('hex');
  lastResponse = '';

  constructor(
    readonly message: SipMessage,
    readonly from: SipPeer,
    private readonly layer: SipTransactions,
  ) {}

  respond(code: number, extra: readonly SipHeader[] = [], body = ''): void {
    this.lastResponse = buildSipResponse({
      request: this.message,
      code,
      toTag: this.toTag,
      peer: this.from,
      extra,
      body,
    });
    this.layer.send(this.lastResponse, this.from);
  }
}

interface ClientTransaction {
  cancel: () => void;
}

export interface SipTransactionHandlers {
  invite(message: SipMessage, from: SipPeer, transaction: InviteTransaction): void;
  request(message: SipMessage, from: SipPeer, transaction: NonInviteTransaction): void;
}

/** Куда слать BYE: `to` — заголовок с тегом терминала, `peer` — адрес UDP. */
export interface SipBye {
  uri: string;
  from: string;
  to: string;
  callId: string;
  peer: SipPeer;
  /** Наш адрес в Via: тот, с которого терминал нас видит. */
  host: string;
  port: number;
}

export class SipTransactions {
  private readonly invites = new Map<string, InviteTransaction>();
  private readonly invitesByCall = new Map<string, InviteTransaction>();
  private readonly nonInvites = new Map<string, NonInviteTransaction>();
  private readonly clients = new Map<string, ClientTransaction>();
  private readonly timers = new Set<SipTimer>();
  private localCseq = 1;

  counts(): { invites: number; calls: number; nonInvites: number; timers: number; clients: number } {
    return {
      invites: this.invites.size,
      calls: this.invitesByCall.size,
      nonInvites: this.nonInvites.size,
      timers: this.timers.size,
      clients: this.clients.size,
    };
  }

  /** Таймер, который вычёркивает себя из набора, отработав или будучи отменённым. */
  private track(ms: number, fn: () => void): SipTimer {
    const timer = this.clock.delay(ms, () => {
      this.timers.delete(timer);
      fn();
    });
    this.timers.add(timer);
    return {
      cancel: () => {
        timer.cancel();
        this.timers.delete(timer);
      },
    };
  }

  /** После финального ответа держим транзакцию 32 с и убираем из обеих карт. */
  retain(transaction: InviteTransaction): void {
    this.track(TIMER_H_MS, () => {
      const branch = viaBranch(headerValue(transaction.message, 'via'));
      if (this.invites.get(branch) === transaction) this.invites.delete(branch);
      const callId = headerValue(transaction.message, 'call-id');
      if (callId && this.invitesByCall.get(callId) === transaction) this.invitesByCall.delete(callId);
      transaction.stopRetransmit();
    });
  }

  constructor(
    readonly clock: SipClock,
    readonly send: (message: string, to: SipPeer) => void,
    private readonly handlers: SipTransactionHandlers,
  ) {}

  handle(message: SipMessage, from: SipPeer): void {
    if (message.status !== null) {
      this.onResponse(message);
      return;
    }
    switch (message.method) {
      case 'INVITE':
        this.onInvite(message, from);
        return;
      case 'ACK':
        this.onAck(message);
        return;
      case 'CANCEL':
        this.onCancel(message, from);
        return;
      default:
        this.onNonInvite(message, from);
    }
  }

  /** Клиентская не-INVITE транзакция: первый BYE сразу, дальше таймер E до ответа или F. */
  sendBye(bye: SipBye): void {
    const branch = `z9hG4bK${randomBytes(6).toString('hex')}`;
    const cseq = this.localCseq++;
    const text = buildSipRequest({
      method: 'BYE',
      uri: bye.uri,
      via: `SIP/2.0/UDP ${bye.host}:${bye.port};branch=${branch};rport`,
      from: bye.from,
      to: bye.to,
      callId: bye.callId,
      cseq,
    });
    this.send(text, bye.peer);
    let interval = T1_MS;
    const started = this.clock.now();
    let timerE: SipTimer | null = null;
    let timerF: SipTimer | null = null;
    const finish = (): void => {
      timerE?.cancel();
      timerF?.cancel();
      this.clients.delete(branch);
    };
    const tick = (): void => {
      if (this.clock.now() - started >= TIMER_F_MS) {
        finish();
        return;
      }
      this.send(text, bye.peer);
      interval = Math.min(interval * 2, T2_MS);
      timerE = this.clock.delay(interval, tick);
    };
    timerF = this.clock.delay(TIMER_F_MS, finish);
    timerE = this.clock.delay(T1_MS, tick);
    this.clients.set(branch, { cancel: finish });
  }

  dispose(): void {
    for (const invite of this.invites.values()) invite.stopRetransmit();
    for (const client of this.clients.values()) client.cancel();
    for (const timer of this.timers) timer.cancel();
    this.timers.clear();
    this.invites.clear();
    this.invitesByCall.clear();
    this.nonInvites.clear();
    this.clients.clear();
  }

  private onInvite(message: SipMessage, from: SipPeer): void {
    const branch = viaBranch(headerValue(message, 'via'));
    const existing = this.invites.get(branch);
    if (existing) {
      if (existing.lastResponse) this.send(existing.lastResponse, from);
      return;
    }
    const transaction = new InviteTransaction(message, from, this);
    this.invites.set(branch, transaction);
    const callId = headerValue(message, 'call-id');
    if (callId) this.invitesByCall.set(callId, transaction);
    transaction.respond(100);
    this.handlers.invite(message, from, transaction);
  }

  private onAck(message: SipMessage): void {
    const byBranch = this.invites.get(viaBranch(headerValue(message, 'via')));
    const byCall = this.invitesByCall.get(headerValue(message, 'call-id') ?? '');
    (byBranch ?? byCall)?.receiveAck();
  }

  private onCancel(message: SipMessage, from: SipPeer): void {
    const key = `${viaBranch(headerValue(message, 'via'))}|CANCEL|${headerValue(message, 'cseq') ?? ''}`;
    if (this.nonInvites.has(key)) {
      this.onNonInvite(message, from);
      return;
    }
    const transaction = new NonInviteTransaction(message, from, this);
    this.nonInvites.set(key, transaction);
    this.track(TIMER_J_MS, () => this.nonInvites.delete(key));
    transaction.respond(200);
    const invite =
      this.invites.get(viaBranch(headerValue(message, 'via'))) ??
      this.invitesByCall.get(headerValue(message, 'call-id') ?? '');
    // Уже ответили 2xx — диалог жив, 487 не шлём. Отказ ещё не ушёл — шлём.
    if (!invite || invite.acked || invite.finalCode !== null) return;
    invite.respond(487);
    invite.receiveCancel();
  }

  private onNonInvite(message: SipMessage, from: SipPeer): void {
    const key = `${viaBranch(headerValue(message, 'via'))}|${message.method ?? ''}|${headerValue(message, 'cseq') ?? ''}`;
    const existing = this.nonInvites.get(key);
    if (existing) {
      if (existing.lastResponse) this.send(existing.lastResponse, from);
      return;
    }
    const transaction = new NonInviteTransaction(message, from, this);
    this.nonInvites.set(key, transaction);
    this.track(TIMER_J_MS, () => this.nonInvites.delete(key));
    this.handlers.request(message, from, transaction);
  }

  private onResponse(message: SipMessage): void {
    const branch = viaBranch(headerValue(message, 'via'));
    this.clients.get(branch)?.cancel();
  }
}
