import { describe, expect, it } from 'bun:test';
import { UI_MESSAGES } from '@reflex/shared';
import { SipDiagnostics, type SipDiagnosticsSource } from './sip-diagnostics';

describe('диагностика SIP', () => {
  it('два экземпляра диагностики не делят состояние', () => {
    const first = new SipDiagnostics();
    const second = new SipDiagnostics();
    const source: SipDiagnosticsSource = {
      registration: () => null,
      dropped: 7,
      now: () => 0,
      listening: false,
      boundPort: 0,
    };
    first.bind(source);
    expect(first.view('device-1')).toEqual({
      registeredUntil: null,
      line: UI_MESSAGES.intercom.sipNotListening,
      dropped: 7,
    });
    expect(second.view('device-1')).toEqual({
      registeredUntil: null,
      line: UI_MESSAGES.intercom.sipNotRegistered,
      dropped: 0,
    });
  });
});
