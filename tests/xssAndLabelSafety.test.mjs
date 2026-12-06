import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { escapeHtml, buildLabelPrintDocument, renderSafeMarkdownHtml } from '../services/safeHtml.ts';

test('escapeHtml neutralizes HTML tags, attributes, quotes and ampersands', () => {
  const payload = `<img src=x onerror="alert('xss')">&<script>steal()</script>`;
  const escaped = escapeHtml(payload);
  assert.equal(escaped.includes('<'), false);
  assert.equal(escaped.includes('>'), false);
  assert.equal(escaped.includes('"'), false);
  assert.equal(escaped.includes("'"), false);
  assert.equal(
    escaped,
    '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;&lt;script&gt;steal()&lt;/script&gt;',
  );
});

test('buildLabelPrintDocument preserves thermal printer dimensions and layout while neutralizing XSS and removing CDN scripts', () => {
  const config = {
    width: 50,
    height: 25,
    columns: 2,
    columnGap: 2,
    rows: 1,
    rowGap: 0,
    orientation: 'landscape',
    fontSize: 8,
    showPrice: true,
    showName: true,
    showSku: true,
    showSupplier: true,
    barcodeWidth: 1.5,
    barcodeHeight: 30,
    horizontalOffset: 1.5,
    verticalOffset: 0.5,
    centerOffset: 1,
  };

  const xssStore = `Tienda <script>alert(1)</script>`;
  const xssProduct = `Blusa <img src=x onerror=alert(2)>`;
  const xssSku = `SKU" onload="alert(3)`;
  const xssSupplier = `Prov <svg onload=alert(4)>`;

  const html = buildLabelPrintDocument({
    config,
    pages: [[
      {
        storeName: xssStore,
        productName: xssProduct,
        barcodeValue: xssSku,
        sku: xssSku,
        cipherCode: '261206-ABCDE',
        priceText: '$ 99.900',
        supplier: xssSupplier,
        isFirstCol: true,
        isLastCol: false,
      },
      null,
    ]],
    applyCenterOffset: true,
  });

  // Zero script tags and zero external CDN references
  assert.equal(/<script\b/i.test(html), false, 'label document must not contain <script> tags');
  assert.equal(html.includes('cdn.jsdelivr.net'), false, 'label document must not load external CDN scripts');
  assert.equal(/<img\b/i.test(html), false, 'XSS img payload must be escaped');
  const svgTags = html.match(/<svg\b[^>]*>/gi) ?? [];
  assert.equal(svgTags.length, 1, 'only the single barcode <svg> placeholder should exist');
  assert.match(
    svgTags[0],
    /^<svg class="barcode" data-barcode-value="[^"]*" data-barcode-width="\d+(?:\.\d+)?" data-barcode-height="\d+(?:\.\d+)?">$/,
    'barcode <svg> must only contain safe escaped data-* attributes',
  );

  // Escaped text and barcode data attributes preserved
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(2)&gt;'));
  assert.ok(html.includes('&lt;svg onload=alert(4)&gt;'));
  assert.ok(html.includes('data-barcode-value="SKU&quot; onload=&quot;alert(3)"'));

  // Exact thermal printer dimensions & layout preserved (2*50 + 2 = 102mm x 25mm)
  assert.ok(html.includes('size: 102mm 25mm;'));
  assert.ok(html.includes('grid-template-columns: repeat(2, 50mm);'));
  assert.ok(html.includes('grid-template-rows: repeat(1, 25mm);'));
  assert.ok(html.includes('column-gap: 2mm;'));
  assert.ok(html.includes('margin-left: 1.5mm;'));
  assert.ok(html.includes('margin-top: 0.5mm;'));
  assert.ok(html.includes('rotate(-90deg)'));
  assert.ok(html.includes('padding-left: 3mm;'));
  assert.ok(html.includes('261206-ABCDE'));
  assert.ok(html.includes('$ 99.900'));
});

test('renderSafeMarkdownHtml formats headings, lists and bold while neutralizing embedded HTML/XSS', () => {
  const md = `## Resumen **Mensual**\n### Detalle <script>alert(1)</script>\n* Producto <img src=x onerror=alert(2)> **Top**`;
  const html = renderSafeMarkdownHtml(md);

  assert.equal(/<script\b/i.test(html), false);
  assert.equal(/<img\b/i.test(html), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(2)&gt;'));
  assert.ok(html.includes('<h2 '));
  assert.ok(html.includes('<h3 '));
  assert.ok(html.includes('<li '));
  assert.ok(html.includes('<strong class="font-bold text-accent">Mensual</strong>'));
  assert.ok(html.includes('<strong class="font-bold text-accent">Top</strong>'));
});

test('label print components no longer embed external CDN scripts or raw template interpolation', async () => {
  for (const rel of ['../components/LabelPrintModal.tsx', '../components/LabelConfigPanel.tsx']) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8');
    assert.equal(src.includes('cdn.jsdelivr.net'), false, `${rel} must not reference cdn.jsdelivr.net`);
    assert.ok(src.includes('buildLabelPrintDocument'), `${rel} must use buildLabelPrintDocument`);
    assert.ok(src.includes('renderBarcodesInDocument'), `${rel} must render barcodes locally`);
  }
});
