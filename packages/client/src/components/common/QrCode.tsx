import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

export interface QrCodeProps {
  /** Что закодировать — например, ссылку подключения Telegram. */
  value: string;
  /** Сторона в пикселях. */
  size?: number;
  /** Подпись для экранного диктора: QR-код — картинка. */
  label: string;
}

/** Поле вокруг кода в модулях: стандарт QR требует 4, иначе камера телефона не находит рамку. */
const QUIET_ZONE = 4;

/**
 * QR-код SVG-путём из матрицы `qrcode-generator` (та же библиотека, что на
 * сервере, ADR-0030). Подложка всегда белая, модули — чёрные, в тёмной теме
 * тоже: светлый код на тёмном фоне многие камеры не читают (`rx-qr`).
 */
export function QrCode({ value, size = 220, label }: QrCodeProps) {
  const { path, extent } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let d = '';
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) d += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
      }
    }
    return { path: d, extent: count + QUIET_ZONE * 2 };
  }, [value]);

  return (
    <svg
      className="rx-qr"
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${extent} ${extent}`}
      shapeRendering="crispEdges"
    >
      <rect width={extent} height={extent} className="rx-qr-bg" />
      <path d={path} fill="currentColor" />
    </svg>
  );
}
