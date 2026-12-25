export function seededOrderKey(id: string, seed: string): number {
  const text = `${seed}\0${id}`;
  let hash = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    hash = Math.imul(hash ^ unit, 16_777_619);
    /** Emoji and other surrogate pairs count once, by their first half. */
    if (unit >= 0xd8_00 && (text.codePointAt(index) ?? 0) > 0xff_ff) index += 1;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85_eb_ca_6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2_b2_ae_35);
  return (hash ^ (hash >>> 16)) >>> 0;
}
