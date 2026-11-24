import { Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { AuditCommittedEntry } from '../../../common/events/audit-committed';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../database/prisma.service';
import { SipAccountsRepository } from './sip-accounts.repository';
import { systemSipClock, type SipClock } from './sip-clock';
import { SipDigest, digestUsername } from './sip-digest';
import {
  headerValue,
  parseSip,
  sipUser,
  type SipMessage,
  type SipPeer,
} from './sip-message';
import { SipDiagnostics, type SipDiagnosticsSource } from './sip-diagnostics';
import { SipRegistrar } from './sip-registrar';
import { SipTransport, sipContactHost } from './sip-transport';
import {
  InviteTransaction,
  NonInviteTransaction,
  SipTransactions,
  type SipBye,
} from './sip-transactions';

/** Методы, которые станция знает, но не выполняет: на них 405, на неизвестные — 501. */
const UNSUPPORTED = new Set(['INFO', 'UPDATE', 'PRACK', 'REFER', 'SUBSCRIBE', 'NOTIFY', 'MESSAGE', 'PUBLISH']);
const ALLOW = 'INVITE, ACK, CANCEL, BYE, OPTIONS, REGISTER';
const MAX_EXPIRES = 3600;

export type SipCallEndReason = 'remote' | 'local' | 'timeout';

export interface SipIncomingCall {
  readonly deviceId: string;
  readonly dialed: string;
  readonly offer: string;
  /** Адрес, с которого пришёл INVITE. RTP принимаем только от него. */
  readonly remoteAddress: string;
  ringing(): void;
  /** `false` — 200 не ушёл: вызов уже завершён или ответ уже дан. */
  answer(answerSdp: string): boolean;
  reject(code: number): void;
  hangUp(): void;
  on(event: 'acked', listener: () => void): void;
  on(event: 'cancelled', listener: () => void): void;
  on(event: 'ended', listener: (reason: SipCallEndReason) => void): void;
}

interface Peer {
  deviceId: string;
  username: string | null;
}

interface DeviceRow {
  id: string;
  host: string | null;
  enabled: boolean;
  adoptionState: string;
  sipAccount: { username: string } | null;
}

function requestedExpires(message: SipMessage): number {
  const contact = headerValue(message, 'contact') ?? '';
  const raw = headerValue(message, 'expires') ?? /(?:^|;)expires=(\d+)/i.exec(contact)?.[1];
  if (raw === undefined) return MAX_EXPIRES;
  const seconds = Number(raw);
  if (!Number.isInteger(seconds) || seconds < 0) return MAX_EXPIRES;
  return Math.min(seconds, MAX_EXPIRES);
}

function contactWithExpires(contact: string, seconds: number): string {
  if (/expires=/i.test(contact)) return contact.replace(/expires=\d+/i, `expires=${seconds}`);
  return `${contact};expires=${seconds}`;
}

function angleUri(contact: string | undefined, fallback: string): string {
  const angled = /<([^>]+)>/.exec(contact ?? '');
  if (angled?.[1]) return angled[1];
  const bare = contact?.split(';')[0]?.trim();
  return bare ? bare : fallback;
}

class LiveCall implements SipIncomingCall {
  readonly deviceId: string;
  readonly dialed: string;
  readonly offer: string;
  readonly remoteAddress: string;
  private phase: 'open' | 'ringing' | 'answered' | 'done' = 'open';
  private sawAck = false;
  private readonly ackedListeners: Array<() => void> = [];
  private readonly cancelledListeners: Array<() => void> = [];
  private readonly endedListeners: Array<(reason: SipCallEndReason) => void> = [];

  constructor(
    private readonly station: SipStation,
    private readonly peer: Peer,
    private readonly from: SipPeer,
    private readonly invite: SipMessage,
    private readonly transaction: InviteTransaction,
    private readonly fromUser: string,
  ) {
    this.deviceId = peer.deviceId;
    this.dialed = sipUser(invite.requestUri ?? '') ?? '';
    this.offer = invite.body;
    this.remoteAddress = from.address;
    transaction.onAck(() => this.markAcked());
    transaction.onCancel(() => this.cancel());
    // §13.3.1.4: 200 без ACK за 32 с — диалог всё же подтверждён, его рвём BYE.
    transaction.onTimeout(() => {
      if (this.phase === 'answered') this.sendBye();
      this.finish('timeout');
    });
  }

  ringing(): void {
    if (this.phase !== 'open') return;
    this.phase = 'ringing';
    this.transaction.respond(180, [['Contact', this.contactHeader()]]);
    this.station.record(this.peer, 'INVITE', '180');
  }

  /**
   * `false` — 200 не ушёл (CANCEL уже закрыл транзакцию или ответ уже дан).
   * Движку вызовов (шаг 215) это нужно, чтобы не считать разговор начатым.
   */
  answer(answerSdp: string): boolean {
    if (this.phase === 'done' || this.phase === 'answered') return false;
    this.phase = 'answered';
    this.transaction.respond(200, [['Contact', this.contactHeader()]], answerSdp);
    this.station.record(this.peer, 'INVITE', '200');
    return true;
  }

  reject(code: number): void {
    if (this.phase === 'done' || this.phase === 'answered') return;
    const safe = code >= 300 && code <= 699 ? code : 603;
    this.transaction.respond(safe);
    this.station.record(this.peer, 'INVITE', String(safe));
    this.finish('local');
  }

  /**
   * До `200` диалога нет (RFC 3261 §12.1), и вызываемый не шлёт BYE по раннему
   * диалогу (§15). `487` — ответ на CANCEL (§21.4.16). Свой отказ — `480`
   * Temporarily Unavailable (§21.4.18). BYE только после ответа.
   */
  hangUp(): void {
    if (this.phase === 'done') return;
    if (this.phase !== 'answered') {
      this.reject(480);
      return;
    }
    // Иначе таймер G дошлёт 200 уже после BYE.
    this.transaction.stopRetransmit();
    this.sendBye();
    this.finish('local');
  }

  private sendBye(): void {
    const requestTo = headerValue(this.invite, 'to') ?? '';
    const from = /;tag=/.test(requestTo) ? requestTo : `${requestTo};tag=${this.transaction.toTag}`;
    const bye: SipBye = {
      uri: angleUri(headerValue(this.invite, 'contact'), `sip:${this.fromUser}@${this.from.address}:${this.from.port}`),
      from,
      to: headerValue(this.invite, 'from') ?? '',
      callId: headerValue(this.invite, 'call-id') ?? '',
      peer: this.from,
      host: sipContactHost(this.station.bindAddress, this.from.address),
      port: this.station.boundPort,
    };
    this.station.transactions.sendBye(bye);
    this.station.record(this.peer, 'BYE', 'out');
  }

  on(event: 'acked', listener: () => void): void;
  on(event: 'cancelled', listener: () => void): void;
  on(event: 'ended', listener: (reason: SipCallEndReason) => void): void;
  on(event: 'acked' | 'cancelled' | 'ended', listener: ((reason: SipCallEndReason) => void) | (() => void)): void {
    if (event === 'acked') {
      this.ackedListeners.push(listener as () => void);
      if (this.sawAck) (listener as () => void)();
      return;
    }
    if (event === 'cancelled') {
      this.cancelledListeners.push(listener as () => void);
      if (this.wasCancelled) (listener as () => void)();
      return;
    }
    this.endedListeners.push(listener as (reason: SipCallEndReason) => void);
    if (this.endReason) (listener as (reason: SipCallEndReason) => void)(this.endReason);
  }

  private endReason: SipCallEndReason | null = null;
  private wasCancelled = false;

  remoteEnded(): void {
    this.finish('remote');
  }

  private markAcked(): void {
    if (this.sawAck) return;
    this.sawAck = true;
    for (const listener of this.ackedListeners) listener();
  }

  private cancel(): void {
    if (this.wasCancelled || this.phase === 'done') return;
    this.wasCancelled = true;
    this.phase = 'done';
    this.station.forget(headerValue(this.invite, 'call-id') ?? '');
    for (const listener of this.cancelledListeners) listener();
  }

  private finish(reason: SipCallEndReason): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    this.endReason = reason;
    this.station.forget(headerValue(this.invite, 'call-id') ?? '');
    for (const listener of this.endedListeners) listener(reason);
  }

  private contactHeader(): string {
    const host = sipContactHost(this.station.bindAddress, this.from.address);
    return `<sip:${this.dialed}@${host}:${this.station.boundPort}>`;
  }
}

/**
 * SIP-станция своих терминалов (шаг 213, ADR-0042). Маршрутизации и медиа нет:
 * верхний слой (шаг 215) получает вызов и решает, отвечать ли.
 *
 * INVITE принимается без живой регистрации: разведка 210 (С8) — после перезапуска
 * сервера терминал звонит сразу, `registerStatus` у него остаётся true. Узнаём
 * терминал по адресу принятого устройства и пользователю `From`. Digest на INVITE
 * не спрашиваем: запрос приходит без `Authorization`.
 */
@Injectable()
export class SipStation implements OnModuleInit, OnModuleDestroy, SipDiagnosticsSource {
  private readonly logger = new Logger(SipStation.name);
  private readonly clock: SipClock;
  private readonly transport: SipTransport;
  private readonly digest: SipDigest;
  private readonly registrar = new SipRegistrar();
  readonly transactions: SipTransactions;
  private readonly peers = new Map<string, Peer>();
  private readonly hostByDevice = new Map<string, string>();
  private readonly calls = new Map<string, LiveCall>();
  private inviteHandler: ((call: SipIncomingCall) => void) | null = null;
  private unsubscribe: (() => void) | null = null;
  private reloadChain: Promise<void> = Promise.resolve();
  private started = false;
  private unparsed = 0;
  listening = false;
  bindAddress = '0.0.0.0';
  boundPort = 0;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly accounts: SipAccountsRepository,
    private readonly domainEvents: DomainEventsService,
    private readonly diagnostics: SipDiagnostics,
    // Интерфейс без токена: Nest не должен его искать. Тесты передают ручные часы.
    @Optional() clock?: SipClock,
  ) {
    const time = clock ?? systemSipClock;
    this.clock = time;
    this.transport = new SipTransport(time);
    this.digest = new SipDigest(time);
    this.transactions = new SipTransactions(time, (message, to) => this.transport.send(message, to), {
      invite: (message, from, transaction) => this.handleInvite(message, from, transaction),
      request: (message, from, transaction) => this.onRequest(message, from, transaction),
    });
  }

  async onModuleInit(): Promise<void> {
    // Домофония выключена (ADR-0052): порт не занимаем, учётки не читаем, на аудит не подписываемся.
    if (!this.config.intercomEnabled) return;
    await this.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  onInvite(handler: (call: SipIncomingCall) => void): void {
    this.inviteHandler = handler;
  }

  now(): number {
    return this.clock.now();
  }

  get dropped(): number {
    return this.transport.dropped + this.unparsed;
  }

  registration(deviceId: string): { expiresAt: number } | null {
    const binding = this.registrar.active(deviceId, this.clock.now());
    return binding ? { expiresAt: binding.expiresAt } : null;
  }

  resetRateLimits(): void {
    this.transport.resetRateLimits();
  }

  async settled(): Promise<void> {
    await this.reloadChain;
  }

  tracked(): { invites: number; calls: number; nonInvites: number; timers: number; clients: number; nonces: number; buckets: number } {
    return { ...this.transactions.counts(), nonces: this.digest.nonceCount, buckets: this.transport.bucketCount };
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.bindAddress = this.config.intercomSipBind;
    try {
      const bound = await this.transport.bind(this.config.intercomSipPort, this.config.intercomSipBind);
      this.boundPort = bound.port;
      this.transport.listen((payload, from) => this.onDatagram(payload, from));
      this.listening = true;
    } catch {
      // Порт занят или нет прав: СКУД живёт, станция молчит. Текст ошибки сокета не пишем.
      this.listening = false;
      this.logger.error('SIP station failed to bind');
    }
    this.diagnostics.onAccount((deviceId) => {
      const run = this.reloadChain.then(() => this.reload(deviceId));
      this.reloadChain = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    });
    this.reloadChain = this.reloadChain.then(() => this.reload(null));
    await this.reloadChain;
    this.unsubscribe = this.domainEvents.on('audit.committed', ({ entries }) => this.onAudit(entries));
    this.diagnostics.bind(this);
  }

  async close(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.diagnostics.onAccount(null);
    if (this.diagnostics.boundTo(this)) this.diagnostics.bind(null);
    this.transactions.dispose();
    await this.transport.close();
    this.listening = false;
    this.started = false;
  }

  record(peer: Peer | undefined, what: string, result: string): void {
    this.logger.log(`SIP ${what} device=${peer?.deviceId ?? '-'} ${result}`);
  }

  forget(callId: string): void {
    this.calls.delete(callId);
  }

  async reload(deviceId: string | null): Promise<void> {
    // Сначала чтение. Замена списка — целиком после await: иначе INVITE в окне
    // запроса получает 403 на любой `device.*`.
    const select = { id: true, host: true, enabled: true, adoptionState: true, sipAccount: { select: { username: true } } } as const;
    if (deviceId === null) {
      const rows = await this.prisma.device.findMany({
        where: { enabled: true, adoptionState: 'adopted', host: { not: null } },
        select,
      });
      this.peers.clear();
      this.hostByDevice.clear();
      for (const row of rows) this.remember(row);
    } else {
      const row = await this.prisma.device.findUnique({ where: { id: deviceId }, select });
      const previous = this.hostByDevice.get(deviceId);
      if (previous) this.peers.delete(previous);
      this.hostByDevice.delete(deviceId);
      if (row) this.remember(row);
    }
    this.transport.setAllowed(this.peers.keys());
  }

  private onAudit(entries: readonly AuditCommittedEntry[]): void {
    for (const entry of entries) {
      if (!entry.type.startsWith('device.')) continue;
      const deviceId = entry.deviceId;
      this.reloadChain = this.reloadChain.then(() => this.reload(deviceId)).catch(() => undefined);
    }
  }

  private remember(row: DeviceRow): void {
    if (!row.enabled || row.adoptionState !== 'adopted' || !row.host) return;
    this.peers.set(row.host, { deviceId: row.id, username: row.sipAccount?.username ?? null });
    this.hostByDevice.set(row.id, row.host);
  }

  private onDatagram(payload: Buffer, from: SipPeer): void {
    const message = parseSip(payload.toString('latin1'));
    if (!message) {
      this.unparsed += 1;
      return;
    }
    this.transactions.handle(message, from);
  }

  private handleInvite(message: SipMessage, from: SipPeer, transaction: InviteTransaction): void {
    const peer = this.peers.get(from.address);
    const fromUser = sipUser(headerValue(message, 'from'));
    this.record(peer, 'INVITE', '100');
    if (!peer?.username || fromUser !== peer.username) {
      transaction.respond(403);
      this.record(peer, 'INVITE', '403');
      return;
    }
    const call = new LiveCall(this, peer, from, message, transaction, fromUser);
    const callId = headerValue(message, 'call-id');
    if (callId) this.calls.set(callId, call);
    try {
      this.inviteHandler?.(call);
    } catch {
      this.logger.error('SIP INVITE handler failed');
    }
  }

  private onRequest(message: SipMessage, from: SipPeer, transaction: NonInviteTransaction): void {
    const peer = this.peers.get(from.address);
    switch (message.method) {
      case 'REGISTER':
        void this.onRegister(message, from, peer, transaction);
        return;
      case 'OPTIONS':
        transaction.respond(200, [['Allow', ALLOW]]);
        this.record(peer, 'OPTIONS', '200');
        return;
      case 'BYE':
        this.onBye(message, peer, transaction);
        return;
      default: {
        const method = message.method ?? '-';
        if (UNSUPPORTED.has(method)) {
          transaction.respond(405, [['Allow', ALLOW]]);
          this.record(peer, method, '405');
        } else {
          transaction.respond(501);
          this.record(peer, method, '501');
        }
      }
    }
  }

  private async onRegister(
    message: SipMessage,
    from: SipPeer,
    peer: Peer | undefined,
    transaction: NonInviteTransaction,
  ): Promise<void> {
    if (!peer) return;
    const authorization = headerValue(message, 'authorization');
    if (!authorization) {
      transaction.respond(401, [['WWW-Authenticate', this.digest.challenge(from.address)]]);
      this.record(peer, 'REGISTER', '401');
      return;
    }
    const username = digestUsername(authorization);
    if (!username || username !== peer.username) {
      transaction.respond(403);
      this.record(peer, 'REGISTER', '403');
      return;
    }
    let password: string;
    try {
      const found = await this.accounts.passwordOf(this.prisma, peer.deviceId);
      if (found === null) {
        transaction.respond(403);
        this.record(peer, 'REGISTER', '403');
        return;
      }
      password = found;
    } catch {
      transaction.respond(403);
      this.record(peer, 'REGISTER', '403');
      return;
    }
    if (!this.digest.verify(authorization, 'REGISTER', password, from.address)) {
      transaction.respond(403);
      this.record(peer, 'REGISTER', '403');
      return;
    }
    const seconds = requestedExpires(message);
    const contact = headerValue(message, 'contact') ?? `<sip:${username}@${from.address}:${from.port}>`;
    this.registrar.set(peer.deviceId, contact, seconds, this.clock.now());
    transaction.respond(200, [
      ['Contact', contactWithExpires(contact, seconds)],
      ['Expires', String(seconds)],
    ]);
    this.record(peer, 'REGISTER', seconds === 0 ? '200 removed' : '200');
  }

  private onBye(message: SipMessage, peer: Peer | undefined, transaction: NonInviteTransaction): void {
    transaction.respond(200);
    this.record(peer, 'BYE', '200');
    const callId = headerValue(message, 'call-id') ?? '';
    this.calls.get(callId)?.remoteEnded();
  }
}
