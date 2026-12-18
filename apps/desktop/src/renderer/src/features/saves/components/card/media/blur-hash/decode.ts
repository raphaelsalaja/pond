const ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";
const CODES = new Uint8Array(128).fill(255);
for (let value = 0; value < ALPHABET.length; value++) {
  CODES[ALPHABET.charCodeAt(value)] = value;
}

const MAX_COMPONENTS = 9;
const CHANNELS = 3;

function read83(hash: string, from: number, to: number): number {
  let value = 0;
  for (let index = from; index < to; index++) {
    const digit = CODES[hash.charCodeAt(index)] ?? 255;
    if (digit === 255) throw new Error("Invalid blurhash character");
    value = value * 83 + digit;
  }
  return value;
}

function toLinear(value: number): number {
  const share = value / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
}

function toSrgb(value: number): number {
  const share = Math.max(0, Math.min(1, value));
  return share <= 0.0031308
    ? Math.trunc(share * 12.92 * 255 + 0.5)
    : Math.trunc((1.055 * share ** (1 / 2.4) - 0.055) * 255 + 0.5);
}

function signedSquare(value: number): number {
  return Math.sign(value) * value * value;
}

const waves = new Map<number, Float64Array>();

/** `cos(π·pixel·component/size)` for every pixel and component, which is the same for every hash at one size. */
function wavesFor(size: number): Float64Array {
  const held = waves.get(size);
  if (held) return held;
  const table = new Float64Array(size * MAX_COMPONENTS);
  for (let pixel = 0; pixel < size; pixel++) {
    for (let component = 0; component < MAX_COMPONENTS; component++) {
      table[pixel * MAX_COMPONENTS + component] = Math.cos(
        (Math.PI * pixel * component) / size,
      );
    }
  }
  waves.set(size, table);
  return table;
}

/**
 * Decodes a blurhash to a `size`×`size` RGBA square, as the `blurhash` package does. A fast scroll mounts hundreds of
 * placeholders, and that package works out two cosines for every pixel of every component of each one.
 */
export function decodeBlurhash(hash: string, size: number): Uint8ClampedArray {
  const packed = read83(hash, 0, 1);
  const rows = Math.floor(packed / 9) + 1;
  const columns = (packed % 9) + 1;
  if (hash.length !== 4 + 2 * rows * columns) {
    throw new Error("Invalid blurhash length");
  }
  const peak = (read83(hash, 1, 2) + 1) / 166;
  const colors = new Float64Array(rows * columns * CHANNELS);
  const average = read83(hash, 2, 6);
  colors[0] = toLinear(average >> 16);
  colors[1] = toLinear((average >> 8) & 255);
  colors[2] = toLinear(average & 255);
  for (let index = 1; index < rows * columns; index++) {
    const value = read83(hash, 4 + index * 2, 6 + index * 2);
    const at = index * CHANNELS;
    colors[at] = signedSquare((Math.floor(value / 361) - 9) / 9) * peak;
    colors[at + 1] =
      signedSquare(((Math.floor(value / 19) % 19) - 9) / 9) * peak;
    colors[at + 2] = signedSquare(((value % 19) - 9) / 9) * peak;
  }

  const table = wavesFor(size);
  const pixels = new Uint8ClampedArray(size * size * 4);
  const line = new Float64Array(columns * CHANNELS);
  for (let y = 0; y < size; y++) {
    line.fill(0);
    for (let row = 0; row < rows; row++) {
      const wave = table[y * MAX_COMPONENTS + row] ?? 0;
      for (let index = 0; index < line.length; index++) {
        line[index] =
          (line[index] ?? 0) +
          (colors[row * columns * CHANNELS + index] ?? 0) * wave;
      }
    }
    for (let x = 0; x < size; x++) {
      const at = (y * size + x) * 4;
      for (let channel = 0; channel < CHANNELS; channel++) {
        let value = 0;
        for (let column = 0; column < columns; column++) {
          value +=
            (line[column * CHANNELS + channel] ?? 0) *
            (table[x * MAX_COMPONENTS + column] ?? 0);
        }
        pixels[at + channel] = toSrgb(value);
      }
      pixels[at + 3] = 255;
    }
  }
  return pixels;
}
