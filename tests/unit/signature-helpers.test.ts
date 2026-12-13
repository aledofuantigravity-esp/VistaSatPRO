import { describe, expect, it } from 'vitest';
import { computeTrimBoundsFromPixels } from '@/lib/signature-helpers';

describe('signature-helpers', () => {
  it('devuelve null cuando el lienzo está completamente en blanco o transparente', () => {
    const empty = new Uint8ClampedArray(10 * 10 * 4).fill(255);
    expect(computeTrimBoundsFromPixels(empty, 10, 10, 2)).toBeNull();

    const transparent = new Uint8ClampedArray(10 * 10 * 4).fill(0);
    expect(computeTrimBoundsFromPixels(transparent, 10, 10, 2)).toBeNull();
  });

  it('recorta márgenes blancos alrededor del trazo respetando el padding y los límites del canvas', () => {
    const width = 20;
    const height = 12;
    const pixels = new Uint8ClampedArray(width * height * 4).fill(255);

    const paintPixel = (x: number, y: number, r = 1, g = 32, b = 103) => {
      const idx = (y * width + x) * 4;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    };

    // Trazo entre (6, 4) y (12, 7)
    paintPixel(6, 4);
    paintPixel(12, 7);

    expect(computeTrimBoundsFromPixels(pixels, width, height, 2)).toEqual({
      sx: 4,
      sy: 2,
      sw: 11, // x 4..14
      sh: 8,  // y 2..9
    });

    // Padding grande clamped dentro de [0..width-1, 0..height-1]
    expect(computeTrimBoundsFromPixels(pixels, width, height, 50)).toEqual({
      sx: 0,
      sy: 0,
      sw: 20,
      sh: 12,
    });
  });
});
