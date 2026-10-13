import fontkit from '@pdf-lib/fontkit';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PDFDocument } from 'pdf-lib';

/**
 * Шрифты PDF (ADR-0030, п. 2): Noto Sans из `packages/server/assets/fonts/`,
 * читаются один раз при первом PDF и держатся в памяти (~860 КБ). Встраивает их
 * каждый документ сам — подмножеством своих глифов.
 *
 * Путь — через `fileURLToPath`, не `URL.pathname`: на Windows тот даёт `/D:/...`.
 */
export interface PdfFontBytes {
  readonly regular: Uint8Array;
  readonly bold: Uint8Array;
  /**
   * Запасной — Noto Sans Math: знаки, которых нет в Noto Sans (стрелка «→» в
   * «Снаружи → Офис», ≤ ≥, ● ▲ ★). Один на обычный и полужирный текст.
   */
  readonly symbols: Uint8Array;
}

const FONTS_DIR = new URL('../../../../assets/fonts/', import.meta.url);

let cached: PdfFontBytes | undefined;

export function pdfFontBytes(): PdfFontBytes {
  cached ??= {
    regular: readFileSync(fileURLToPath(new URL('NotoSans-Regular.ttf', FONTS_DIR))),
    bold: readFileSync(fileURLToPath(new URL('NotoSans-Bold.ttf', FONTS_DIR))),
    symbols: readFileSync(fileURLToPath(new URL('NotoSansMath-Regular.ttf', FONTS_DIR))),
  };
  return cached;
}

/** Есть ли в шрифте глиф для символа — по разобранному шрифту из кэша `plainFontkit`. */
export function fontHasGlyph(bytes: Uint8Array, codePoint: number): boolean {
  return plainFontkit.create(bytes).hasGlyphForCodePoint(codePoint);
}

/** Интерфейс fontkit, который принимает pdf-lib (сам тип он наружу не экспортирует). */
type Fontkit = Parameters<PDFDocument['registerFontkit']>[0];
type FontkitFont = ReturnType<Fontkit['create']>;
type GlyphRun = ReturnType<FontkitFont['layout']>;

/** Разобранный шрифт — на процесс: разбор TTF не повторяется на каждый документ. */
const parsedFonts = new WeakMap<Uint8Array, FontkitFont>();

/**
 * fontkit для `PDFDocument.registerFontkit` — без shaping OpenType (шаг 142).
 *
 * pdf-lib берёт из `font.layout(text)` только `glyphs` — и для ширины
 * (`widthOfTextAtSize`), и для рисования (`encodeText`); сдвиги `positions`
 * (кернинг GPOS) он не использует. А сам `layout` прогоняет строку через
 * таблицы GSUB/GPOS Noto Sans (все письменности): ~0,5 мс на строку из
 * 45 символов, 44 с на PDF из 5000 строк. Здесь `layout` — прямое отображение
 * символов в глифы по `cmap` (`glyphsForString`), в сотни раз быстрее.
 *
 * Что теряется: подстановки GSUB — лигатуры и формы букв сложных письменностей
 * (арабская, индийские). Кириллице и латинице они не нужны. Текст приводится
 * к NFC: «й» из «и» + U+0306 становится одним глифом, а не буквой с отдельной
 * дужкой (её положение задаёт GPOS, который pdf-lib всё равно не применяет).
 * Ширина считается из тех же глифов, что рисуются, — перенос строк точный.
 *
 * Подключается через публичный интерфейс `Fontkit` pdf-lib, а не правкой его
 * внутренностей. Шрифт — экземпляр fontkit с подменённым `layout`; кэш на
 * байты TTF держит только шрифты из `pdfFontBytes`.
 */
export const plainFontkit: Fontkit = {
  create(buffer, postscriptName) {
    let font = parsedFonts.get(buffer);
    if (!font) {
      font = fontkit.create(buffer, postscriptName);
      const shaped = font.layout.bind(font);
      font.layout = (text) => plainGlyphRun(font!, text.normalize('NFC'), shaped);
      parsedFonts.set(buffer, font);
    }
    return font;
  },
};

function plainGlyphRun(font: FontkitFont, text: string, shaped: FontkitFont['layout']): GlyphRun {
  const glyphs = font.glyphsForString(text);
  let advanceWidth = 0;
  const positions = glyphs.map((glyph) => {
    advanceWidth += glyph.advanceWidth;
    return { xAdvance: glyph.advanceWidth, yAdvance: 0, xOffset: 0, yOffset: 0 };
  });
  return {
    glyphs,
    positions,
    script: '',
    language: null,
    direction: 'ltr',
    features: {},
    advanceWidth,
    advanceHeight: 0,
    // Рамка требует контуров глифов — дорого и pdf-lib не нужна; считается по запросу.
    get bbox() {
      return shaped(text).bbox;
    },
  };
}
