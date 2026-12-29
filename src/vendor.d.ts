declare module 'gifenc' {
  type Options = { format?: 'rgb565' | 'rgb444' | 'rgba4444'; oneBitAlpha?: boolean | number };
  export function quantize(rgba: Uint8Array | Uint8ClampedArray, colours: number, options?: Options): number[][];
  export function applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: number[][], format?: string): Uint8Array;
  export function GIFEncoder(): { writeFrame(index: Uint8Array, width: number, height: number, options: object): void; finish(): void; bytes(): Uint8Array };
}
declare module 'heic-to/csp' {
  export function heicTo(options: { blob: Blob; type: 'bitmap' }): Promise<ImageBitmap>;
}

/** Where the big engines are, and how big. Filled in when the site is built (see scripts/versions.mjs). */
declare const __ENGINES__: { office: string; ocr: string; box: string; officeSizes: Record<string, number> };
