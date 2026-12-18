import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const projectRoot = path.resolve(import.meta.dirname, '..');
const manualDir = path.join(projectRoot, 'scripts', 'manual');
const playwrightPath = path.join(projectRoot, 'node_modules', 'playwright');
const { chromium } = require(playwrightPath);

const css = fs.readFileSync(path.join(manualDir, 'manual.css'), 'utf8');
const part1 = fs.readFileSync(path.join(manualDir, 'part1_inicio_roles.html'), 'utf8');
const part2 = fs.readFileSync(path.join(manualDir, 'part2_operativa_partes.html'), 'utf8');
const part3 = fs.readFileSync(path.join(manualDir, 'part3_planificacion_equipo_faq.html'), 'utf8');

const embedImages = (content) =>
  content.replace(/src="images\/([^"]+)"/g, (_match, fileName) => {
    const imgPath = path.join(manualDir, 'images', fileName);
    if (!fs.existsSync(imgPath)) {
      throw new Error(`Falta imagen referenciada en el manual: ${imgPath}`);
    }
    const b64 = fs.readFileSync(imgPath).toString('base64');
    return `src="data:image/png;base64,${b64}"`;
  });

const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VistaSatPRO — Manual de Usuario Oficial por Roles y Flujos SAT</title>
  <style>${css}</style>
</head>
<body>
  <div class="content">
    ${embedImages(part1)}
    ${embedImages(part2)}
    ${embedImages(part3)}
  </div>
</body>
</html>`;

// Verificar que todos los enlaces internos (#cap-XX) tienen su destino id="cap-XX"
const ids = new Set(Array.from(html.matchAll(/\bid="([^"]+)"/g), (m) => m[1]));
const missingTargets = Array.from(html.matchAll(/href="#([^"]+)"/g), (m) => m[1]).filter(
  (ref) => !ids.has(ref)
);
if (missingTargets.length > 0) {
  throw new Error(`Enlaces internos rotos detectados: ${missingTargets.join(', ')}`);
}

const docsDir = path.join(projectRoot, 'docs');
const publicDocsDir = path.join(projectRoot, 'public', 'docs');
fs.mkdirSync(docsDir, { recursive: true });
fs.mkdirSync(publicDocsDir, { recursive: true });

const outPublicPdf = path.join(publicDocsDir, 'Manual_Usuario_VistaSatPRO.pdf');
const outDocsPdf = path.join(docsDir, 'Manual_Usuario_VistaSatPRO.pdf');

// Directorio temporal opcional de capturas fuera del repositorio si se solicita --preview
const previewDir = process.argv.includes('--preview')
  ? 'C:\\Users\\aledo\\.gemini\\antigravity\\brain\\70b75dd3-0900-4cb7-ab75-78967fc1d977\\scratch'
  : null;

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'networkidle', timeout: 30000 }).catch(async () => {
    await page.setContent(html, { waitUntil: 'load' });
  });
  await page.evaluate(() => document.fonts?.ready);
  await page.emulateMedia({ media: 'print' });

  await page.pdf({
    path: outPublicPdf,
    format: 'A4',
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: false,
  });

  fs.copyFileSync(outPublicPdf, outDocsPdf);

  const pdfBuffer = fs.readFileSync(outPublicPdf);
  const pdfText = pdfBuffer.toString('latin1');
  const pageMatches = pdfText.match(/\/Type\s*\/Page\b(?!s)/g);
  const pageCount = pageMatches ? pageMatches.length : 0;

  if (previewDir && fs.existsSync(previewDir)) {
    const previewPage = await browser.newPage();
    await previewPage.setViewportSize({ width: 794, height: 1123 });
    await previewPage.setContent(html, { waitUntil: 'networkidle', timeout: 30000 }).catch(async () => {
      await previewPage.setContent(html, { waitUntil: 'load' });
    });
    await previewPage.evaluate(() => document.fonts?.ready);

    const targets = [
      { name: 'manual_preview_cover.png', selector: '.cover-page' },
      { name: 'manual_preview_toc.png', selector: '#cap-00' },
      { name: 'manual_preview_roles.png', selector: '#cap-01' },
      { name: 'manual_preview_customers.png', selector: '#cap-04' },
      { name: 'manual_preview_new_task.png', selector: '#cap-05' },
      { name: 'manual_preview_trash.png', selector: '#cap-06' },
      { name: 'manual_preview_project_inc.png', selector: '#cap-07-incidencia' },
      { name: 'manual_preview_calendar.png', selector: '#cap-08' },
      { name: 'manual_preview_cat_reports.png', selector: '#cap-09' },
      { name: 'manual_preview_equipment.png', selector: '#cap-10' },
      { name: 'manual_preview_profile_sec.png', selector: '#cap-11' },
      { name: 'manual_preview_faq.png', selector: '#cap-12' },
    ];

    for (const target of targets) {
      const loc = previewPage.locator(target.selector).first();
      if ((await loc.count()) > 0) {
        await loc.scrollIntoViewIfNeeded();
        await previewPage.waitForTimeout(100);
        await previewPage.screenshot({
          path: path.join(previewDir, target.name),
          fullPage: false,
        });
      }
    }
    await previewPage.close();
  }

  console.log(
    JSON.stringify({
      ok: true,
      outPublicPdf,
      outDocsPdf,
      sizeBytes: pdfBuffer.length,
      sizeKB: Math.round((pdfBuffer.length / 1024) * 10) / 10,
      pageCount,
    })
  );
} finally {
  await browser.close();
}
