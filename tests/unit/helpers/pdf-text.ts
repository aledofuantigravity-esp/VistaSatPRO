/**
 * Decodifica el texto visible dentro de un Blob/Buffer PDF generado por jsPDF,
 * incluyendo fuentes TrueType Unicode incrustadas (como Poppins) mediante sus mapas /ToUnicode.
 */
export async function extractPdfText(source: Blob | ArrayBuffer | Uint8Array): Promise<string> {
  const bytes =
    source instanceof Uint8Array
      ? source
      : source instanceof ArrayBuffer
      ? new Uint8Array(source)
      : new Uint8Array(await source.arrayBuffer());

  const raw = Buffer.from(bytes).toString('latin1');

  // 1. Extraer todos los objetos numerados `N 0 obj ... endobj`
  const objBodies = new Map<number, string>();
  const objRegex = /(\d+)\s+0\s+obj\b([\s\S]*?)\bendobj\b/g;
  let match: RegExpExecArray | null;
  while ((match = objRegex.exec(raw)) !== null) {
    objBodies.set(Number(match[1]), match[2]);
  }

  // 2. Mapear nombre de recurso de fuente (/F15) -> objeto Type0 -> objeto ToUnicode -> diccionario hex->char
  const fontAliasToObj = new Map<string, number>();
  for (const body of objBodies.values()) {
    const fontDictMatch = /\/Font\s*<<([\s\S]*?)>>/.exec(body);
    if (!fontDictMatch) continue;
    const pairRegex = /\/(F\d+)\s+(\d+)\s+0\s+R/g;
    let pm: RegExpExecArray | null;
    while ((pm = pairRegex.exec(fontDictMatch[1])) !== null) {
      fontAliasToObj.set(pm[1], Number(pm[2]));
    }
  }

  const cmapByFontAlias = new Map<string, Map<string, string>>();
  for (const [alias, fontObjId] of fontAliasToObj.entries()) {
    const fontBody = objBodies.get(fontObjId);
    if (!fontBody) continue;
    const toUniMatch = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(fontBody);
    if (!toUniMatch) continue;
    const cmapBody = objBodies.get(Number(toUniMatch[1]));
    if (!cmapBody) continue;

    const cmap = new Map<string, string>();
    const bfCharBlock = /beginbfchar([\s\S]*?)endbfchar/g;
    let bcm: RegExpExecArray | null;
    while ((bcm = bfCharBlock.exec(cmapBody)) !== null) {
      const entryRegex = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
      let em: RegExpExecArray | null;
      while ((em = entryRegex.exec(bcm[1])) !== null) {
        const srcHex = em[1].toLowerCase().padStart(4, '0');
        const dstHex = em[2];
        let decoded = '';
        for (let i = 0; i < dstHex.length; i += 4) {
          const code = parseInt(dstHex.slice(i, i + 4), 16);
          if (!Number.isNaN(code)) decoded += String.fromCharCode(code);
        }
        cmap.set(srcHex, decoded);
      }
    }
    cmapByFontAlias.set(alias, cmap);
  }

  // 3. Recorrer los operadores de texto en todos los streams de contenido
  const parts: string[] = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let sm: RegExpExecArray | null;
  while ((sm = streamRegex.exec(raw)) !== null) {
    const stream = sm[1];
    // Ignorar streams binarios de fuentes TTF o imágenes
    if (!stream.includes('BT') && !stream.includes('Tj') && !stream.includes('TJ')) {
      continue;
    }

    let currentFont = '';
    const tokenRegex = /\/(F\d+)\s+[\d.]+\s+Tf|<([0-9a-fA-F]+)>\s*Tj|\(([^)]*)\)\s*Tj|\[([^\]]+)\]\s*TJ/g;
    let tm: RegExpExecArray | null;
    while ((tm = tokenRegex.exec(stream)) !== null) {
      if (tm[1]) {
        currentFont = tm[1];
      } else if (tm[2]) {
        parts.push(decodeHexRun(tm[2], cmapByFontAlias.get(currentFont)));
      } else if (tm[3] !== undefined) {
        parts.push(tm[3].replace(/\\([()\\])/g, '$1'));
      } else if (tm[4]) {
        const inner = tm[4];
        const innerRegex = /<([0-9a-fA-F]+)>|\(([^)]*)\)/g;
        let im: RegExpExecArray | null;
        let combined = '';
        while ((im = innerRegex.exec(inner)) !== null) {
          if (im[1]) combined += decodeHexRun(im[1], cmapByFontAlias.get(currentFont));
          else if (im[2] !== undefined) combined += im[2].replace(/\\([()\\])/g, '$1');
        }
        if (combined) parts.push(combined);
      }
    }
  }

  return `${parts.join('\n')}\n${raw}`;
}

function decodeHexRun(hex: string, cmap?: Map<string, string>): string {
  if (!cmap || cmap.size === 0) return '';
  let out = '';
  for (let i = 0; i + 4 <= hex.length; i += 4) {
    const chunk = hex.slice(i, i + 4).toLowerCase();
    out += cmap.get(chunk) ?? '';
  }
  return out;
}
