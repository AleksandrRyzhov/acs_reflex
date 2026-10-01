import { connect } from 'node:net';

/**
 * The conflict check before an IP change (step 123; stage2 plan, «Смена IP»):
 * does anything accept a TCP connection at `host:port` — the address and
 * port the terminal is about to take? Nothing is sent: no HTTP, no digest,
 * no password goes to whoever answers.
 *
 * Only an accepted connection counts. A refusal (RST) or silence is "free":
 * a host that is up but does not listen on that port is not detected —
 * telling it apart needs ARP, which an unprivileged process cannot do. The
 * terminal will then fight it for the address; the check after the move
 * notices that another device answers there (DeviceNetworkService).
 *
 * Not through the device's lane: this is not the device — it is the address
 * the device does not have yet.
 */
export function addressAnswers(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (answered: boolean) => {
      socket.destroy();
      resolve(answered);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}
