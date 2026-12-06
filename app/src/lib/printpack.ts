import { PDFDocument } from 'pdf-lib';
import { supabase } from './supabase.ts';
import type { SavedRequest } from './api.ts';

/**
 * One PDF to print per request: the payment request form followed by the
 * receipts that actually need printing.
 *
 * Line items marked `in_person` are deliberately left out — the submitter is
 * handing in the paper original, so printing a copy wastes paper and creates a
 * second document that looks like a second receipt. Their links still go in the
 * sheet row; only the printing is skipped.
 *
 * Receipt PDFs are merged page-for-page; JPEG and PNG are placed on their own
 * letter page, scaled to fit. Anything pdf-lib cannot embed (HEIC, chiefly) is
 * reported rather than silently vanishing from the pack.
 */
export type PrintPack = {
  blob: Blob;
  pages: number;
  /** Files that could not be embedded and must be printed by hand. */
  skipped: string[];
  /** Receipts left out on purpose because the paper original is coming in. */
  handedIn: number;
  /** Receipts actually included in the pack. */
  printed: number;
};

const LETTER: [number, number] = [612, 792];
const MARGIN = 36;

export async function buildPrintPack(req: SavedRequest, formPdf: Uint8Array): Promise<PrintPack> {
  const out = await PDFDocument.create();
  const skipped: string[] = [];

  const form = await PDFDocument.load(formPdf);
  for (const page of await out.copyPages(form, form.getPageIndices())) out.addPage(page);

  let handedIn = 0;
  let printed = 0;

  for (const item of req.line_items) {
    if (item.receipt_mode === 'in_person') {
      handedIn += item.receipts.length;
      continue;                       // the paper original is being handed in
    }
    for (const r of item.receipts) {
      const { data } = await supabase.storage.from('receipts').download(r.storage_path);
      if (!data) { skipped.push(r.storage_path.split('/').pop() ?? 'a receipt'); continue; }
      const bytes = new Uint8Array(await data.arrayBuffer());
      const name = r.storage_path.split('/').pop() ?? 'receipt';

      try {
        if ((r.mime ?? '').includes('pdf')) {
          const doc = await PDFDocument.load(bytes);
          for (const p of await out.copyPages(doc, doc.getPageIndices())) out.addPage(p);
          printed++;
          continue;
        }
        const image = (r.mime ?? '').includes('png')
          ? await out.embedPng(bytes)
          : await out.embedJpg(bytes);
        printed++;
        const page = out.addPage(LETTER);
        const maxW = LETTER[0] - MARGIN * 2;
        const maxH = LETTER[1] - MARGIN * 2;
        const scale = Math.min(maxW / image.width, maxH / image.height, 1);
        const w = image.width * scale;
        const h = image.height * scale;
        page.drawImage(image, {
          x: (LETTER[0] - w) / 2,
          y: (LETTER[1] - h) / 2,
          width: w,
          height: h,
        });
      } catch {
        skipped.push(name);
      }
    }
  }

  const bytes = await out.save();
  return {
    blob: new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' }),
    pages: out.getPageCount(),
    skipped,
    handedIn,
    printed,
  };
}
