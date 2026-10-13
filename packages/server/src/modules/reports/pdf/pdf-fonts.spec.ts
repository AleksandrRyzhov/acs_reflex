import fontkit from '@pdf-lib/fontkit';
import { describe, expect, it } from 'bun:test';
import { pdfFontBytes, plainFontkit } from './pdf-fonts';

/**
 * `plainFontkit` (шаг 142): `layout` без shaping — те же глифы для кириллицы и
 * латиницы, что даёт fontkit, ширина — сумма их ширин.
 */
describe('plainFontkit — глифы без shaping OpenType', () => {
  const plain = plainFontkit.create(pdfFontBytes().regular);
  const shaped = fontkit.create(pdfFontBytes().regular);

  const ids = (run: { glyphs: readonly { id: number }[] }) => run.glyphs.map((glyph) => glyph.id);

  it('кириллица, цифры и знаки — те же глифы, что у fontkit с shaping', () => {
    const text = 'Ёлкина-Щукина Юлия, офис 12 — «Проходная» № 3; 09:07:15 Snaruzhi, Kontora';
    expect(ids(plain.layout(text))).toEqual(ids(shaped.layout(text)));
  });

  it('латинские лигатуры не склеиваются: «ffi» — три глифа, текст копируется буквами', () => {
    expect(plain.layout('Office').glyphs).toHaveLength(6);
    expect(shaped.layout('Office').glyphs.length).toBeLessThan(6);
  });

  it('ширина строки — сумма ширин рисуемых глифов', () => {
    const run = plain.layout('Иванов Иван');
    const sum = run.glyphs.reduce((total, glyph) => total + glyph.advanceWidth, 0);
    expect(run.advanceWidth).toBe(sum);
    expect(run.positions.map((position) => position.xAdvance)).toEqual(run.glyphs.map((glyph) => glyph.advanceWidth));
  });

  it('«и» + знак краткости (U+0306) — один глиф «й» (NFC)', () => {
    expect(plain.layout('й').glyphs.map((glyph) => glyph.id)).toEqual(
      plain.layout('й').glyphs.map((glyph) => glyph.id),
    );
  });

  it('символа нет в шрифте — глиф 0, а не исключение', () => {
    expect(plain.layout('😀').glyphs.map((glyph) => glyph.id)).toEqual([0]);
  });

  it('шрифт разбирается один раз на байты TTF', () => {
    expect(plainFontkit.create(pdfFontBytes().regular)).toBe(plain);
    expect(plainFontkit.create(pdfFontBytes().bold)).not.toBe(plain);
  });
});
