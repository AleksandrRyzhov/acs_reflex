/**
 * The device's TLS certificate, taken before anything is sent to it (step 92).
 *
 * Pinning (ADR-0012, «Канал») needs the terminal's PEM, and the operator
 * confirms it by fingerprint. `fetch` does not expose the peer certificate,
 * so it is read with a bare node:tls handshake: no HTTP request, no
 * credentials — the password never reaches a certificate nobody confirmed.
 */
import { X509Certificate } from 'node:crypto';
import { connect } from 'node:tls';
import { IsapiError } from './isapi-errors';

export type PeerCertificate = {
  pem: string;
  /** SHA-256 of the DER, `AB:CD:…` — the form browsers and openssl show. */
  fingerprint: string;
};

/** Fingerprint of a stored PEM, in the same form as a fresh one. */
export function certificateFingerprint(pem: string): string {
  return new X509Certificate(pem).fingerprint256;
}

function toPem(der: Buffer): string {
  const lines = der.toString('base64').match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

/**
 * TLS handshake without verification (the certificate is self-signed — that is
 * the point of pinning), then close. Failures are IsapiErrors, like the
 * client's: the same `device.*` codes reach the operator.
 */
export function fetchPeerCertificate(host: string, port: number, timeoutMs: number): Promise<PeerCertificate> {
  const fail = (kind: 'timeout' | 'network' | 'badResponse') =>
    new IsapiError({
      kind,
      errorClass: kind === 'badResponse' ? 'device' : 'transient',
      method: 'TLS',
      path: '/',
    });

  return new Promise((resolve, reject) => {
    const socket = connect({
      host,
      port,
      rejectUnauthorized: false,
      // No SNI: the terminal is addressed by IP, and an IP as server name is
      // invalid (RFC 6066).
      servername: '',
    });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(fail('timeout'));
    }, timeoutMs);

    socket.once('secureConnect', () => {
      clearTimeout(timer);
      const raw = socket.getPeerCertificate(true)?.raw;
      socket.end();
      if (!raw || raw.length === 0) {
        reject(fail('badResponse'));
        return;
      }
      const pem = toPem(raw);
      resolve({ pem, fingerprint: certificateFingerprint(pem) });
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      socket.destroy();
      // The error text may quote the address; only the kind goes on. A failed
      // handshake means the port does not speak TLS (HTTP port, not a
      // terminal) — "check address and port", not "certificate changed".
      const code = error.code ?? '';
      reject(fail(/CERT|SSL|TLS|WRONG_VERSION/i.test(code) ? 'badResponse' : 'network'));
    });
  });
}
