import type { Run } from '../lib/doc.ts';
import type { Deck } from '../pdf/render.ts';
import { HEAD, xml, zip } from './zip.ts';

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main', P = 'http://schemas.openxmlformats.org/presentationml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACK = 'http://schemas.openxmlformats.org/package/2006';
const TYPE = 'application/vnd.openxmlformats-officedocument.presentationml';
const NS = `xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"`;
const emu = (points: number) => Math.round(points * 12700);
const rels = (list: [string, string, string][]) => `${HEAD}<Relationships xmlns="${PACK}/relationships">${list.map(([id, type, to]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${to}"/>`).join('')}</Relationships>`;
const EMPTY = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const letters = (r: Run) => `<a:r><a:rPr lang="en-GB" sz="${Math.max(100, Math.round((r.size ?? 11) * 100))}"${r.bold ? ' b="1"' : ''}${r.italic ? ' i="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${(r.color ?? '000000').toUpperCase()}"/></a:solidFill>${r.font ? `<a:latin typeface="${xml(r.font)}"/>` : ''}</a:rPr><a:t>${xml(r.text)}</a:t></a:r>`;

const fill = (c: string) => `<a:solidFill><a:schemeClr val="${c}"/></a:solidFill>`;
const line = `<a:ln w="9525">${fill('phClr')}</a:ln>`;
const THEME = `${HEAD}<a:theme xmlns:a="${A}" name="Plain"><a:themeElements><a:clrScheme name="Plain"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2A33"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2>${['2F6F8F', 'D9643A', '7D9B3F', '8A5A9E', 'C79A2B', '4F6D7A'].map((c, i) => `<a:accent${i + 1}><a:srgbClr val="${c}"/></a:accent${i + 1}>`).join('')}<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Plain"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Plain"><a:fillStyleLst>${fill('phClr').repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill('phClr').repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

export function toPptx({ width, height, slides }: Deck): Uint8Array<ArrayBuffer> {
  const files: Record<string, string | Uint8Array> = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="${TYPE}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${TYPE}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${TYPE}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${TYPE}.slide+xml"/>`).join('')}</Types>`,
    '_rels/.rels': rels([['r1', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="m1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="s${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${emu(width)}" cy="${emu(height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['m1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['t1', 'theme', 'theme/theme1.xml'], ...slides.map((_, i): [string, string, string] => [`s${i + 1}`, 'slide', `slides/slide${i + 1}.xml`])]),
    'ppt/slideMasters/slideMaster1.xml': `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${EMPTY}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="l1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['l1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['t1', 'theme', '../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': `${HEAD}<p:sldLayout ${NS} type="blank"><p:cSld name="Blank"><p:spTree>${EMPTY}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['m1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/theme/theme1.xml': THEME,
  };
  slides.forEach((s, i) => {
    const links: [string, string, string][] = [['l1', 'slideLayout', '../slideLayouts/slideLayout1.xml']];
    let shapes = '', id = 2;
    if (s.back) {
      const name = `page${i + 1}.${s.back.type}`;
      files[`ppt/media/${name}`] = s.back.data;
      links.push(['p1', 'image', `../media/${name}`]);
      shapes += `<p:pic><p:nvPicPr><p:cNvPr id="${id++}" name="Background"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="p1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    }
    for (const b of s.boxes) {
      const pitch = `<a:lnSpc><a:spcPts val="${Math.round(b.pitch * 100)}"/></a:lnSpc>`;
      shapes += `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id++}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(b.x)}" y="${emu(b.y)}"/><a:ext cx="${emu(b.w + 4)}" cy="${emu(b.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${b.lines.map((l) => `<a:p><a:pPr marL="${emu(Math.max(0, l.x))}" indent="0">${b.lines.length > 1 ? pitch : ''}<a:buNone/></a:pPr>${l.runs.map(letters).join('')}</a:p>`).join('')}</p:txBody></p:sp>`;
    }
    files[`ppt/slides/slide${i + 1}.xml`] = `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${EMPTY}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels(links);
  });
  return zip(files);
}
