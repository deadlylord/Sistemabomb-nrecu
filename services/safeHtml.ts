import type { LabelConfig } from '../types';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, ch => HTML_ESCAPES[ch]);
}

export function safeCssNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export interface PrintableLabelItem {
  storeName: string;
  productName?: string;
  barcodeValue: string;
  sku?: string;
  cipherCode?: string;
  priceText?: string;
  supplier?: string;
  isFirstCol?: boolean;
  isLastCol?: boolean;
}

export interface LabelDocumentOptions {
  config: LabelConfig;
  pages: (PrintableLabelItem | null)[][];
  nowrapProductName?: boolean;
  applyCenterOffset?: boolean;
}

/**
 * Generates a script-free, XSS-safe print HTML document preserving exact
 * thermal-printer dimensions, grid layout, orientation, and per-store offsets.
 * Barcodes are rendered by the caller via local `jsbarcode` against the iframe DOM.
 */
export function buildLabelPrintDocument({
  config,
  pages,
  nowrapProductName = false,
  applyCenterOffset = false,
}: LabelDocumentOptions): string {
  const width = safeCssNumber(config.width, 50);
  const height = safeCssNumber(config.height, 25);
  const columns = Math.max(1, Math.round(safeCssNumber(config.columns, 1)));
  const rows = Math.max(1, Math.round(safeCssNumber(config.rows, 1)));
  const columnGap = safeCssNumber(config.columnGap, 0);
  const rowGap = safeCssNumber(config.rowGap, 0);
  const horizontalOffset = safeCssNumber(config.horizontalOffset, 0);
  const verticalOffset = safeCssNumber(config.verticalOffset, 0);
  const centerOffset = safeCssNumber(config.centerOffset, 0);
  const fontSize = safeCssNumber(config.fontSize, 8);
  const barcodeWidth = safeCssNumber(config.barcodeWidth, 1.5);
  const barcodeHeight = safeCssNumber(config.barcodeHeight, 30);
  const isLandscape = config.orientation === 'landscape';

  const totalWidth = width * columns + columnGap * (columns - 1);
  const totalHeight = height * rows + rowGap * (rows - 1);

  const pagesHtml = pages
    .map(page => {
      const cells = page
        .map(item => {
          if (!item) {
            return '<div class="label"><div class="label-inner"></div></div>';
          }
          const inlinePadding = applyCenterOffset
            ? [
                item.isFirstCol ? `padding-left: ${2 + centerOffset}mm;` : '',
                item.isLastCol ? `padding-right: ${2 + centerOffset}mm;` : '',
              ]
                .filter(Boolean)
                .join(' ')
            : '';
          const styleAttr = inlinePadding ? ` style="${inlinePadding}"` : '';

          return `<div class="label"><div class="label-inner"${styleAttr}>` +
            `<div class="store-name">${escapeHtml(item.storeName)}</div>` +
            (item.productName !== undefined ? `<div class="product-name">${escapeHtml(item.productName)}</div>` : '') +
            `<svg class="barcode" data-barcode-value="${escapeHtml(item.barcodeValue)}" data-barcode-width="${barcodeWidth}" data-barcode-height="${barcodeHeight}"></svg>` +
            (item.sku !== undefined ? `<div class="sku">${escapeHtml(item.sku)}</div>` : '') +
            (item.cipherCode !== undefined ? `<div class="cipher">${escapeHtml(item.cipherCode)}</div>` : '') +
            (item.priceText !== undefined ? `<div class="price">${escapeHtml(item.priceText)}</div>` : '') +
            (item.supplier ? `<div class="supplier">${escapeHtml(item.supplier)}</div>` : '') +
            `</div></div>`;
        })
        .join('');
      return `<div class="container">${cells}</div>`;
    })
    .join('');

  const productNameCss = nowrapProductName
    ? `font-size: ${fontSize}pt; font-weight: bold; text-transform: uppercase; margin-bottom: 0.5mm; white-space: nowrap; overflow: hidden; width: 100%;`
    : `font-size: ${fontSize}pt; font-weight: bold; text-transform: uppercase; margin-bottom: 0.5mm; white-space: normal; word-break: break-word; overflow: hidden; width: 100%; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.1;`;

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title> </title>
    <style>
      * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      @page {
        size: ${totalWidth}mm ${totalHeight}mm;
        margin: 0 !important;
      }
      @media print {
        html, body {
          margin: 0 !important;
          padding: 0 !important;
        }
        header, footer, nav, aside { display: none !important; }
        @page { margin: 0; }
      }
      body {
        margin: 0;
        padding: 0;
        font-family: 'Courier New', Courier, monospace;
        background-color: white;
      }
      .container {
        display: grid;
        grid-template-columns: repeat(${columns}, ${width}mm);
        grid-template-rows: repeat(${rows}, ${height}mm);
        column-gap: ${columnGap}mm;
        row-gap: ${rowGap}mm;
        width: ${totalWidth}mm;
        height: ${totalHeight}mm;
        max-height: ${totalHeight}mm;
        margin-left: ${horizontalOffset}mm;
        margin-top: ${verticalOffset}mm;
        page-break-after: always;
        break-after: page;
        page-break-inside: avoid;
        align-items: center;
        justify-content: start;
        overflow: hidden;
      }
      .label {
        width: ${width}mm;
        height: ${height}mm;
        max-height: ${height}mm;
        position: relative;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .label-inner {
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
        text-align: center;
        width: 100%;
        height: 100%;
        padding: 1mm;
        overflow: hidden;
        line-height: 1.1;
        ${isLandscape ? `
          width: ${height}mm;
          height: ${width}mm;
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%) rotate(-90deg);
          transform-origin: center;
        ` : `
          width: 100%;
          height: 100%;
        `}
      }
      .store-name { font-size: ${fontSize * 0.8}pt; font-weight: bold; text-transform: uppercase; margin-bottom: 0.5mm; }
      .product-name { ${productNameCss} }
      .barcode {
        width: auto;
        max-width: 98%;
        height: auto;
        margin: 0.2mm 0;
        shape-rendering: crispEdges;
      }
      .sku { font-size: ${fontSize * 0.9}pt; font-weight: bold; }
      .cipher { font-size: ${fontSize * 0.8}pt; font-weight: bold; border-top: 0.2mm solid #000; padding-top: 0.5mm; margin-top: 0.5mm; }
      .price { font-size: ${fontSize * 1.2}pt; font-weight: bold; margin-top: 0.5mm; }
      .supplier { font-size: ${fontSize * 0.7}pt; opacity: 0.7; }
    </style>
  </head>
  <body>${pagesHtml}</body>
</html>`;
}

/**
 * Escapes raw HTML entities before converting a constrained subset of Markdown
 * (h2, h3, bullet items, bold, line breaks) into HTML.
 */
export function renderSafeMarkdownHtml(content: string): string {
  const escaped = escapeHtml(content ?? '');
  return escaped
    .replace(/^### (.*$)/gim, '<h3 class="text-lg font-bold text-gray-800 dark:text-text-light mt-4 mb-2">$1</h3>')
    .replace(/^## (.*$)/gim, '<h2 class="text-xl font-bold text-accent mt-6 mb-3 border-b-2 border-accent/30 pb-1">$1</h2>')
    .replace(/^\* (.*$)/gim, '<li class="ml-5 list-disc">$1</li>')
    .replace(/\*\*(.*?)\*\*/g, '<strong class="font-bold text-accent">$1</strong>')
    .replace(/\n/g, '<br />')
    .replace(/<br \/>(<li\b)/g, '$1')
    .replace(/<\/li><br \/>/g, '</li>');
}

export async function renderBarcodesInDocument(frameDoc: Document): Promise<void> {
  const { default: JsBarcode } = await import('jsbarcode');
  const nodes = Array.from(frameDoc.querySelectorAll('svg.barcode'));
  for (const svg of nodes) {
    const value = svg.getAttribute('data-barcode-value') || '';
    const width = safeCssNumber(svg.getAttribute('data-barcode-width'), 1.5);
    const height = safeCssNumber(svg.getAttribute('data-barcode-height'), 30);
    if (!value) continue;
    try {
      JsBarcode(svg, value, {
        format: 'CODE128',
        width,
        height,
        displayValue: false,
        margin: 0,
        xmlDocument: frameDoc,
      });
    } catch (error) {
      console.warn('No se pudo generar código de barras para etiqueta:', error);
    }
  }
}
