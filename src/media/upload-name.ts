/**
 * Multer decodes a multipart filename as Latin-1 unless told otherwise, so a
 * browser's UTF-8 «الشعار.png» was stored as «Ø§Ù„Ø´Ø¹Ø§Ø±.png» (each
 * UTF-8 byte became one U+0000-U+00FF character). Uploads now pass
 * `defParamCharset: 'utf8'`; this undoes the damage in names stored before.
 *
 * Only a name that is unmistakably such mojibake is changed: every character
 * is ≤ U+00FF, at least one is ≥ U+0080, and its bytes are valid UTF-8 that
 * encode back to exactly the same bytes. A genuine Latin-1 name like
 * «café.jpg» fails that test (a lone 0xE9 isn't valid UTF-8) and is kept.
 */
export function repairMojibake(name: string): string {
  if (!/[\u0080-ÿ]/.test(name) || /[^\u0000-ÿ]/.test(name)) return name;
  const bytes = Buffer.from(name, 'latin1');
  const decoded = bytes.toString('utf8');
  if (decoded.includes('�') || !Buffer.from(decoded, 'utf8').equals(bytes)) return name;
  return decoded;
}
