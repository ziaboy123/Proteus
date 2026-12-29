import type { Sheet } from '../pdf/render.ts';
import { HEAD, xml, zip } from './zip.ts';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACK = 'http://schemas.openxmlformats.org/package/2006';

const column = (i: number): string => (i > 25 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** Numbers go in as numbers so they can be added up. Codes like 007 and phone numbers stay as text. */
function cell(value: string, at: string) {
  const plain = value.replace(/(\d),(?=\d{3}(\D|$))/g, '$1');
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(plain)) return `<c r="${at}"><v>${plain}</v></c>`;
  if (/^-?\d+(\.\d+)?%$/.test(plain)) return `<c r="${at}" s="1"><v>${Number(plain.slice(0, -1)) / 100}</v></c>`;
  return value ? `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>` : '';
}

export function toXlsx(sheets: Sheet[]): Uint8Array<ArrayBuffer> {
  const used = new Set<string>(), names = sheets.map((s) => { let n = s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28), i = 2; while (used.has(n)) n = `${n.slice(0, 25)} ${i++}`; used.add(n); return n; });
  const files: Record<string, string> = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="${PACK}/relationships"><Relationship Id="r1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${HEAD}<Relationships xmlns="${PACK}/relationships">${sheets.map((_, i) => `<Relationship Id="r${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="r${sheets.length + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="${MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" numFmtId="10" applyNumberFormat="1"/></cellXfs></styleSheet>`,
  };
  sheets.forEach((s, i) => {
    const widths = s.rows.reduce((w, r) => { r.forEach((c, x) => (w[x] = Math.max(w[x] ?? 8, Math.min(60, c.length + 2)))); return w; }, [] as number[]);
    files[`xl/worksheets/sheet${i + 1}.xml`] = `${HEAD}<worksheet xmlns="${MAIN}">${widths.length ? `<cols>${widths.map((w, x) => `<col min="${x + 1}" max="${x + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${s.rows.map((r, y) => `<row r="${y + 1}">${r.map((c, x) => cell(c, `${column(x)}${y + 1}`)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  });
  return zip(files);
}
