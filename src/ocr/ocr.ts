import type Tesseract from 'tesseract.js';
import type { Word } from '../pdf/edit.ts';
import type { Report } from '../lib/rpc.ts';

export const languages = { eng: 'English', fra: 'French', deu: 'German', spa: 'Spanish', ita: 'Italian', por: 'Portuguese', nld: 'Dutch', pol: 'Polish' };
export type Language = keyof typeof languages;

const codes: Record<string, Language> = { en: 'eng', fr: 'fra', de: 'deu', es: 'spa', it: 'ita', pt: 'por', nl: 'nld', pl: 'pol' };
export const likelyLanguage = (): Language => codes[navigator.language.slice(0, 2).toLowerCase()] ?? 'eng';

export type Reading = { text: string; words: Word[]; sure: number };

let running: { terminate(): Promise<unknown> } | undefined, stops = 0;
export const stopReading = () => { stops++; void running?.terminate(); running = undefined; };

/** Reads the words off pictures. Everything it needs comes from this site, and the pictures stay here. */
export async function readPictures(pictures: Blob[], language: Language, report: Report): Promise<Reading[]> {
  const { createWorker, OEM } = await import('tesseract.js'), base = `${location.origin}${import.meta.env.BASE_URL}${__ENGINES__.ocr}`.slice(0, -1);
  const before = stops;
  let at = 0;
  report('Getting ready to read', 0);
  // If a download fails it only tells `errorHandler`, and never finishes on its own.
  const reader = await new Promise<Tesseract.Worker>((ok, no) => {
    const failed = () => no(new Error('NOT_LOADED'));
    createWorker(language, OEM.LSTM_ONLY, {
      workerPath: `${base}/worker.min.js`, corePath: base, langPath: `${base}/lang`, gzip: true, workerBlobURL: false, cacheMethod: 'none',
      logger: (m) => { if (m.status === 'recognizing text') report(pictures.length > 1 ? `Reading page ${at + 1} of ${pictures.length}` : 'Reading the words', (at + m.progress) / pictures.length); },
      errorHandler: failed,
    }).then(ok, failed);
  });
  if (stops !== before) { void reader.terminate(); throw new Error('Stopped'); }
  running = reader;
  try {
    const out: Reading[] = [];
    for (; at < pictures.length; at++) {
      const size = await createImageBitmap(pictures[at]), { width, height } = size;
      size.close();
      const { data } = await reader.recognize(pictures[at], {}, { text: true, blocks: true });
      const words = (data.blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((l) => l.words.map((w) => ({
        text: w.text, x: w.bbox.x0 / width, w: (w.bbox.x1 - w.bbox.x0) / width,
        y: l.bbox.y0 / height, h: (l.bbox.y1 - l.bbox.y0) / height, // the whole line's height, so words sit level
      })));
      out.push({ text: data.text.trim(), words, sure: data.confidence });
    }
    return out;
  } finally {
    running = undefined;
    await reader.terminate();
  }
}
