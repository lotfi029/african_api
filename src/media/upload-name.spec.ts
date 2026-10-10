import { describe, expect, it } from 'vitest';
import { repairMojibake } from './upload-name.js';

const garble = (s: string) => Buffer.from(s, 'utf8').toString('latin1');

describe('repairMojibake', () => {
  it('repairs an Arabic name that was decoded as Latin-1', () => {
    expect(repairMojibake(garble('البيت الأفريقي.png'))).toBe('البيت الأفريقي.png');
  });
  it('repairs mixed Arabic and ASCII', () => {
    expect(repairMojibake(garble('logo-شعار 2026.jpg'))).toBe('logo-شعار 2026.jpg');
  });
  it('leaves a plain ASCII name alone', () => {
    expect(repairMojibake('photo_01.webp')).toBe('photo_01.webp');
  });
  it('leaves a correct Arabic name alone', () => {
    expect(repairMojibake('صورة.png')).toBe('صورة.png');
  });
  it('leaves a genuine Latin-1 name alone', () => {
    expect(repairMojibake('café.jpg')).toBe('café.jpg');
    expect(repairMojibake('Ångström.png')).toBe('Ångström.png');
  });
});
