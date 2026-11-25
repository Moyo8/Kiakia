/**
 * Turn a photo or PDF of a letter into text, entirely on this device.
 *
 * - Photos: Tesseract OCR in a Web Worker, served from this app (public/ocr), never a CDN.
 *   One-time download of about 6–7 MB; the language data is then cached in IndexedDB.
 * - PDFs: pdf.js text extraction. Scanned PDFs (no text layer) are rendered page by page
 *   and read with the same OCR.
 *
 * Both libraries are loaded only when someone actually adds a file, so people who paste
 * text never spend data on them.
 */

export type ImportProgress = (label: string, fraction?: number) => void;

/** Rough one-time download sizes, shown before the user spends data. */
export const OCR_DOWNLOAD_MB = 7;
export const PDF_DOWNLOAD_MB = 1.5;

const MAX_PDF_PAGES = 8;

export async function readImage(file: Blob, onProgress?: ImportProgress): Promise<string> {
  const { createWorker, OEM } = await import('tesseract.js');
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/',
    langPath: '/ocr/',
    gzip: true,
    workerBlobURL: false,
    logger: (m: { status: string; progress: number }) =>
      onProgress?.(
        m.status.startsWith('recognizing') ? 'Reading the text on this device' : 'Preparing the text reader (one-time)',
        m.progress,
      ),
  });
  try {
    const { data } = await worker.recognize(file);
    return tidy(data.text);
  } finally {
    await worker.terminate();
  }
}

export async function readPdf(file: Blob, onProgress?: ImportProgress): Promise<string> {
  onProgress?.('Opening the PDF on this device');
  const pdfjs = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
    .promise;
  const pages = Math.min(doc.numPages, MAX_PDF_PAGES);

  let text = '';
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    for (const item of content.items) {
      if ('str' in item) text += item.str + (item.hasEOL ? '\n' : ' ');
    }
    text += '\n\n';
  }
  if (text.replace(/\s/g, '').length > 40) return tidy(text);

  // A scan: no text layer. Render each page and read it with OCR.
  let ocr = '';
  for (let i = 1; i <= pages; i++) {
    onProgress?.(`Reading scanned page ${i} of ${pages} on this device`);
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvas, viewport }).promise;
    const blob = await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not render the page'))), 'image/png'),
    );
    ocr += (await readImage(blob, onProgress)) + '\n\n';
  }
  return tidy(ocr);
}

export function readFile(file: File, onProgress?: ImportProgress): Promise<string> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return readPdf(file, onProgress);
  if (file.type.startsWith('image/')) return readImage(file, onProgress);
  if (file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name)) return file.text();
  return Promise.reject(new Error('Please choose a photo, a PDF or a text file.'));
}

/** Clean OCR noise: trailing spaces, runs of blank lines. */
function tidy(text: string): string {
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
