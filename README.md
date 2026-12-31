# Proteus

![Proteus: turn any file into another](public/share.png)

Turns any file into another, in your browser, without uploading it. **[daniyalzia.co.uk/proteus](https://daniyalzia.co.uk/proteus/)**

Most free converters want your file on their server first. Proteus doesn't have one. The page downloads the converters to your device and does the work there, so the file never goes anywhere, and it carries on working with the internet switched off.

## What it can do

| From | To |
| --- | --- |
| PDF, scans included | Word, PowerPoint, Excel, JPG, PNG, WebP, TIFF, plain text, web page, ebook, Markdown |
| DOCX, DOC, ODT, RTF | PDF, Word, OpenDocument, rich text, plain text, web page, ebook, Markdown |
| XLSX, XLS, ODS, CSV | PDF, Excel, OpenDocument, CSV, web page |
| PPTX, PPT, ODP | PDF, PowerPoint, OpenDocument, JPG, PNG |
| JPG, PNG, HEIC, WebP, AVIF, GIF, TIFF, BMP, SVG | PDF, JPG, PNG, WebP, AVIF, GIF, TIFF, BMP |
| EPUB, MOBI, FB2, CBZ | PDF, EPUB, plain text, web page, JPG |
| TXT, Markdown, HTML | PDF, Word, ebook, web page, Markdown, plain text |

**PDF jobs:** join, split, reorder, rotate, crop, make smaller, sign, fill in forms, make scans searchable, black out text, add or remove a password, watermark, number the pages, strip hidden details.

**Photo jobs:** make smaller, resize, crop, rotate, copy the text out, remove the location. A pile of files gets done in one go.

## How it works

Every reader turns its file into one simple document: headings, paragraphs, lists, tables and pictures. Every writer turns that into a format. Adding a format means writing one reader or one writer, not one for every pair.

The heavy lifting is done by engines compiled to WebAssembly, each in its own worker:

| Engine | Does |
| --- | --- |
| [MuPDF](https://mupdf.com) | Opening, drawing and editing PDFs and ebooks |
| [LibreOffice](https://www.libreoffice.org) | Word, Excel and PowerPoint, old formats included. About 50 MB, only fetched when a file needs it |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | Reading the words off scans and photos, in 8 languages |
| [libheif](https://github.com/strukturag/libheif) | iPhone photos |
| libaom and libwebp, from [jSquash](https://github.com/jamsinclair/jSquash) | AVIF and WebP |

A few decisions worth knowing about:

- **The browser enforces the privacy.** The security headers only let the page talk to its own site, so a mistake in the code couldn't send a file elsewhere. There are no analytics, no cookies and no outside requests.
- **LibreOffice gets its own looser rule.** It builds code as it runs, which the page isn't allowed to do. That permission covers its own folder and nothing else.
- **Blacking out deletes.** The letters and pixels under the box are removed from the file. Only the pages themselves are kept, because a bookmark, a link or a form can hold another copy of the same words. It then checks that they've gone and that nothing beside them went too, and refuses to hand over the PDF if either is wrong.
- **Phones do without LibreOffice,** because they don't give a web page enough memory. Newer Office files still become PDFs there, with a slightly simpler layout. Older ones need a computer.

## Running it

Needs Node 22.18 or newer.

```bash
npm install
npm run dev
```

`npm run build` writes the site to `dist/`. The first one takes about six minutes, because it squeezes the engines as small as they go, and after that it's seconds. The result is plain files for any web server. It expects to live at `/proteus/` and needs the headers in [`nginx/`](nginx), or LibreOffice won't start.

## Tests

```bash
npm test               # the PDF tools, and the web server's headers
npm run test:browser   # the page itself and every conversion, in Chrome
```

The browser tests first check that nothing on the page works until someone chooses a file. Then they take a sample of every file type, convert each one to everything it's offered, and open the results with something other than Proteus to check they hold what they should. They need a Mac, for its picture tools, and Chrome.

## Where things are

```
src/App.tsx       the page, one screen at a time
src/formats.ts    what each kind of file can become
src/convert.ts    picks the reader, the writer and the engine for a job
src/read/         files in
src/write/        files out
src/pdf/          the PDF tools
src/images/       photos
src/ocr/          reading scans
src/office/       LibreOffice
src/sw.js         keeps a copy for offline
nginx/            how it's served
```

## Licence

[AGPL-3.0](LICENSE), because MuPDF is. If you run a changed version for other people, you have to share your changes with them. Everything else it's built from is listed in [licences.txt](https://daniyalzia.co.uk/proteus/licences.txt).
