import type { jsPDF } from 'jspdf';
import { registerPoppinsFonts } from '@/lib/pdf-fonts';
import { sanitizePdfText } from '@/lib/pdf-helpers';

export type RgbTuple = readonly [number, number, number];

export const PDF_FONT = 'Poppins';

/**
 * Paleta unificada con la interfaz de shop.vistalegre.com y VistaSatPRO.
 */
export const PDF_COLORS = {
  NAVY: [1, 32, 103] as RgbTuple,
  NAVY_DARK: [35, 47, 93] as RgbTuple,
  MAGENTA: [213, 8, 86] as RgbTuple,
  PETROL: [0, 72, 118] as RgbTuple,
  PLUM: [94, 54, 84] as RgbTuple,
  CHARCOAL: [33, 37, 41] as RgbTuple,
  DARK_GREY: [51, 51, 51] as RgbTuple,
  MID_GREY: [102, 102, 102] as RgbTuple,
  LIGHT_GREY: [131, 131, 131] as RgbTuple,
  OFF_WHITE: [247, 247, 247] as RgbTuple,
  STRIP_BG: [244, 244, 244] as RgbTuple,
  SOFT_NAVY: [238, 242, 249] as RgbTuple,
  BORDER: [225, 225, 225] as RgbTuple,
  WHITE: [255, 255, 255] as RgbTuple,
  SUCCESS: [26, 122, 74] as RgbTuple,
  SUCCESS_BG: [232, 246, 239] as RgbTuple,
  WARNING: [180, 106, 8] as RgbTuple,
  WARNING_BG: [254, 243, 199] as RgbTuple,
  DANGER: [212, 0, 0] as RgbTuple,
  DANGER_BG: [254, 226, 226] as RgbTuple,
  INFO: [14, 116, 169] as RgbTuple,
  INFO_BG: [224, 242, 254] as RgbTuple,
} as const;

export function setPdfFill(doc: jsPDF, rgb: RgbTuple): void {
  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
}

export function setPdfDraw(doc: jsPDF, rgb: RgbTuple): void {
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
}

export function setPdfText(doc: jsPDF, rgb: RgbTuple): void {
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
}

/**
 * Registra la fuente oficial Poppins en el PDF y la establece como tipografía activa.
 */
export function applyPdfTheme(doc: jsPDF): void {
  registerPoppinsFonts(doc);
  doc.setFont(PDF_FONT, 'normal');
}

/**
 * Dibuja la marca tipográfica corporativa VistaSatPRO en Poppins.
 */
export function drawBrandWordmark(
  doc: jsPDF,
  x: number,
  y: number,
  fontSize = 17.5
): void {
  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(fontSize);

  setPdfText(doc, PDF_COLORS.NAVY);
  doc.text('Vista', x, y);
  const w1 = doc.getTextWidth('Vista');

  setPdfText(doc, PDF_COLORS.MAGENTA);
  doc.text('Sat', x + w1, y);
  const w2 = doc.getTextWidth('Sat');

  setPdfText(doc, PDF_COLORS.NAVY_DARK);
  doc.text('PRO', x + w1 + w2, y);
}

/**
 * Dibuja la franja superior corporativa (#012067 con bloque acento #D50856).
 */
export function drawShopTopBar(doc: jsPDF): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  setPdfFill(doc, PDF_COLORS.NAVY);
  doc.rect(0, 0, pageWidth, 2.2, 'F');
  setPdfFill(doc, PDF_COLORS.MAGENTA);
  doc.rect(0, 0, 38, 2.2, 'F');
}

/**
 * Dibuja una franja contextual limpia (#F4F4F4 con borde #E1E1E1), al estilo de la barra
 * de migas de pan de shop.vistalegre.com. Devuelve la coordenada Y final.
 */
export function drawContextStrip(
  doc: jsPDF,
  y: number,
  margin: number,
  leftText: string,
  rightText?: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - margin * 2;
  const h = 6.5;

  setPdfFill(doc, PDF_COLORS.STRIP_BG);
  setPdfDraw(doc, PDF_COLORS.BORDER);
  doc.setLineWidth(0.25);
  doc.rect(margin, y, contentWidth, h, 'FD');

  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(7.4);
  setPdfText(doc, PDF_COLORS.NAVY_DARK);
  doc.text(sanitizePdfText(leftText), margin + 3, y + 4.3);

  if (rightText) {
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.2);
    setPdfText(doc, PDF_COLORS.MID_GREY);
    doc.text(sanitizePdfText(rightText), pageWidth - margin - 3, y + 4.3, {
      align: 'right',
    });
  }

  return y + h;
}

/**
 * Dibuja un pie de página corporativo uniforme en todas las páginas del documento.
 */
export function drawUnifiedPdfFooter(
  doc: jsPDF,
  margin: number,
  leftLabel: string
): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const totalPages = doc.getNumberOfPages();

  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    setPdfDraw(doc, PDF_COLORS.BORDER);
    doc.setLineWidth(0.25);
    doc.line(margin, 284, pageWidth - margin, 284);

    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(7.2);
    setPdfText(doc, PDF_COLORS.MID_GREY);
    doc.text(sanitizePdfText(leftLabel), margin, 288.2);

    doc.setFont(PDF_FONT, 'bold');
    setPdfText(doc, PDF_COLORS.NAVY_DARK);
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - margin, 288.2, {
      align: 'right',
    });
  }
}
