import type { PDFFont } from 'pdf-lib';
import { fontHasGlyph, type PdfFontBytes } from './pdf-fonts';

/** Кусок строки одним шрифтом. */
export interface TextRun {
  readonly font: PDFFont;
  readonly text: string;
}

export interface PdfFonts {
  readonly regular: PDFFont;
  readonly bold: PDFFont;
  readonly symbols: PDFFont;
}

/** Покрытие шрифтов статично — решение по символу запоминается на процесс. */
const fromSymbols = new Map<string, boolean>();

/**
 * Текст PDF по шрифтам (шаг 142): символ, которого нет в Noto Sans, но есть в
 * запасном (Noto Sans Math), рисуется запасным — иначе «→» стал бы пустым
 * квадратом. Ширина считается по тем же кускам, что рисуются: перенос и
 * выравнивание точные. Символа нет нигде — остаётся в основном (глиф 0).
 */
export class PdfText {
  constructor(
    readonly fonts: PdfFonts,
    private readonly bytes: PdfFontBytes,
  ) {}

  runs(text: string, bold: boolean): TextRun[] {
    const primary = bold ? this.fonts.bold : this.fonts.regular;
    const primaryBytes = bold ? this.bytes.bold : this.bytes.regular;
    const runs: TextRun[] = [];
    let current = '';
    let currentSymbols = false;
    for (const char of text.normalize('NFC')) {
      const symbols = this.useSymbols(char, primaryBytes, bold);
      if (current !== '' && symbols !== currentSymbols) {
        runs.push({ font: currentSymbols ? this.fonts.symbols : primary, text: current });
        current = '';
      }
      current += char;
      currentSymbols = symbols;
    }
    if (current !== '') runs.push({ font: currentSymbols ? this.fonts.symbols : primary, text: current });
    return runs;
  }

  width(text: string, size: number, bold: boolean): number {
    let width = 0;
    for (const run of this.runs(text, bold)) width += run.font.widthOfTextAtSize(run.text, size);
    return width;
  }

  private useSymbols(char: string, primaryBytes: Uint8Array, bold: boolean): boolean {
    const key = bold ? `b${char}` : char;
    let symbols = fromSymbols.get(key);
    if (symbols === undefined) {
      const codePoint = char.codePointAt(0)!;
      symbols = !fontHasGlyph(primaryBytes, codePoint) && fontHasGlyph(this.bytes.symbols, codePoint);
      fromSymbols.set(key, symbols);
    }
    return symbols;
  }
}
