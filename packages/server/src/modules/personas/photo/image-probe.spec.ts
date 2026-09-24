import { describe, expect, it } from 'bun:test';
import { buildJpeg, buildPng, concat, jpegSof } from '../../../testing/test-images';
import { probeImage } from './image-probe';

describe('probeImage', () => {
  it('PNG: тип и размеры из IHDR', () => {
    expect(probeImage(buildPng(640, 480))).toEqual({ mime: 'image/png', width: 640, height: 480 });
  });

  it('PNG без IHDR на своём месте → null', () => {
    const png = buildPng(640, 480);
    png[12] = 0x00;
    expect(probeImage(png)).toBeNull();
  });

  it('JPEG baseline (SOF0)', () => {
    expect(probeImage(buildJpeg(1024, 768))).toEqual({ mime: 'image/jpeg', width: 1024, height: 768 });
  });

  it('JPEG progressive (SOF2)', () => {
    expect(probeImage(buildJpeg(300, 200, { sofMarker: 0xc2 }))).toEqual({
      mime: 'image/jpeg',
      width: 300,
      height: 200,
    });
  });

  it('байты-заполнители FF перед маркером пропускаются', () => {
    const jpeg = concat(Uint8Array.from([0xff, 0xd8, 0xff, 0xff, 0xff]), jpegSof(120, 130).subarray(1));
    expect(probeImage(jpeg)).toEqual({ mime: 'image/jpeg', width: 120, height: 130 });
  });

  it('маркеры без длины (RSTn) пропускаются сами по себе', () => {
    const jpeg = concat(Uint8Array.from([0xff, 0xd8, 0xff, 0xd0]), jpegSof(150, 160));
    expect(probeImage(jpeg)).toEqual({ mime: 'image/jpeg', width: 150, height: 160 });
  });

  it('SOS раньше SOF → null', () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x04, 0x00, 0x00, ...jpegSof(200, 200)]);
    expect(probeImage(jpeg)).toBeNull();
  });

  it('EOI раньше SOF → null', () => {
    expect(probeImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
  });

  it('обрезанный файл → null', () => {
    const jpeg = buildJpeg(200, 200);
    // Обрыв внутри SOF0: SOI(2) + APP0(18) + 5 байт SOF — размеров ещё нет.
    expect(probeImage(jpeg.subarray(0, 25))).toBeNull();
    expect(probeImage(buildPng(200, 200).subarray(0, 20))).toBeNull();
    expect(probeImage(Uint8Array.from([0xff, 0xd8, 0xff]))).toBeNull();
  });

  it('текст с расширением .jpg → null', () => {
    expect(probeImage(new TextEncoder().encode('это не картинка, хоть и photo.jpg'))).toBeNull();
    expect(probeImage(new Uint8Array())).toBeNull();
  });

  it('сегмент, длина которого выходит за границу буфера → null', () => {
    // APP0 заявляет 0x1000 байт, а файл кончается раньше.
    expect(probeImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x10, 0x00, 0x4a, 0x46]))).toBeNull();
  });

  it('длина сегмента меньше 2 → null, а не вечный цикл', () => {
    expect(probeImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0xff, 0xe0]))).toBeNull();
  });

  it('мусор вместо маркера после сегмента → null', () => {
    expect(probeImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0x12, 0x34]))).toBeNull();
  });
});
