import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const read = path => readFile(new URL('../'+path, import.meta.url), 'utf8');

test('Sidebar desktop conserva un carril fijo de iconos y un indicador de alertas independiente', async () => {
  const header = await read('components/Header.tsx');
  const css = await read('styles/tailwind.css');
  const aside = header.split('Desktop sidebar:')[1].split('</aside>')[0];
  assert.match(aside, /data-pinned=\{!isDesktopSidebarCollapsed\}/);
  assert.match(aside, /aria-pressed=\{!isDesktopSidebarCollapsed\}/);
  assert.match(aside, /Anclar menú.*Desanclar menú/);
  assert.match(aside, /aria-current=\{isActive \? 'page'/);
  assert.match(aside, /vestika-sidebar-alert absolute/);
  assert.doesNotMatch(aside, /transition-all|justify-center px-2/);
  assert.match(css, /\.vestika-sidebar-icon\s*\{[^}]*flex: 0 0 3\.5rem/);
  assert.match(css, /\.vestika-sidebar-label\s*\{[^}]*visibility: var\(--vestika-sidebar-label-visibility\)/);
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*\.vestika-desktop-sidebar\[data-pinned="false"\]:hover\s*\{[^}]*width: 15rem/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none/);
});

test('Solamente anclar o desanclar modifica el espacio del catálogo y conserva la preferencia', async () => {
  const header = await read('components/Header.tsx');
  const app = await read('components/App.tsx');
  assert.match(header, /setProperty\('--vestika-sidebar-width', isDesktopSidebarCollapsed \? '5rem' : '15rem'\)/);
  assert.match(header, /localStorage\.getItem\('sidebarCollapsed'\)/);
  assert.match(header, /localStorage\.setItem\('sidebarCollapsed', String\(next\)\)/);
  assert.match(app, /lg:pl-\[calc\(var\(--vestika-sidebar-width,15rem\)\+1\.25rem\)\]/);
  assert.doesNotMatch(app, /transition-\[padding-left\]/);
  assert.match(header, /<nav aria-label="Navegación principal" className="lg:hidden/);
});
