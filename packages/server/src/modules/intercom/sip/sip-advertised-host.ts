import { createSocket, type SocketType } from 'node:dgram';

/**
 * Адрес сервера, с которого терминал достучится до SIP-станции (шаг 214).
 *
 * UDP `connect` без отправки: ядро выбирает локальный интерфейс к этому хосту,
 * пакет в сеть не уходит. Несколько интерфейсов и NAT перекрывает
 * `INTERCOM_SIP_ADVERTISED_HOST` — это делает вызывающий, сюда приходит уже
 * адрес терминала.
 */
export function localAddressToward(host: string, port = 5060): Promise<string | null> {
  const family: SocketType = host.includes(':') ? 'udp6' : 'udp4';
  return new Promise((resolve) => {
    const socket = createSocket(family);
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // Сокет уже закрыт ошибкой.
      }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 1_000);
    socket.once('error', () => finish(null));
    try {
      socket.connect(port, host, () => {
        const address = socket.address();
        if (typeof address === 'string' || address.address === '0.0.0.0' || address.address === '::') finish(null);
        else finish(address.address);
      });
    } catch {
      finish(null);
    }
  });
}
