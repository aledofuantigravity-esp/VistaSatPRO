export interface SignatureTrimBounds {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Calcula el rectángulo mínimo que envuelve los píxeles visibles (no blancos y no
 * transparentes) de una firma sobre un buffer RGBA de tamaño `width × height`.
 * Devuelve `null` si el lienzo está vacío.
 */
export function computeTrimBoundsFromPixels(
  data: Uint8ClampedArray | number[],
  width: number,
  height: number,
  padding = 16
): SignatureTrimBounds | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return null;
  }

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const idx = rowOffset + x * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];

      // Ignorar píxeles transparentes o blanco sólido del fondo del pad
      const isInkPixel = a > 12 && (r < 245 || g < 245 || b < 245);
      if (!isInkPixel) continue;

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  const pad = Math.max(0, Math.round(padding));
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const ex = Math.min(width - 1, maxX + pad);
  const ey = Math.min(height - 1, maxY + pad);

  return {
    sx,
    sy,
    sw: Math.max(1, ex - sx + 1),
    sh: Math.max(1, ey - sy + 1),
  };
}

/**
 * Recorta automáticamente los márgenes blancos vacíos alrededor de los trazos
 * del canvas de firma para que se vea nítida, grande y bien proporcionada en la ficha y PDF.
 */
export function trimSignatureCanvas(
  sourceCanvas: HTMLCanvasElement,
  options?: { padding?: number; backgroundColor?: string }
): string {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  if (width <= 0 || height <= 0) {
    return sourceCanvas.toDataURL('image/png');
  }

  const ctx = sourceCanvas.getContext('2d');
  if (!ctx) {
    return sourceCanvas.toDataURL('image/png');
  }

  const padding =
    options?.padding ?? Math.max(14, Math.round(Math.min(width, height) * 0.05));
  const imageData = ctx.getImageData(0, 0, width, height);
  const bounds = computeTrimBoundsFromPixels(
    imageData.data,
    width,
    height,
    padding
  );

  if (!bounds) {
    return sourceCanvas.toDataURL('image/png');
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = bounds.sw;
  outCanvas.height = bounds.sh;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    return sourceCanvas.toDataURL('image/png');
  }

  outCtx.fillStyle = options?.backgroundColor ?? '#FFFFFF';
  outCtx.fillRect(0, 0, bounds.sw, bounds.sh);
  outCtx.drawImage(
    sourceCanvas,
    bounds.sx,
    bounds.sy,
    bounds.sw,
    bounds.sh,
    0,
    0,
    bounds.sw,
    bounds.sh
  );

  return outCanvas.toDataURL('image/png');
}
