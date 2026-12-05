import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ROOT_DIR } from '../app/core/config.ts';

/** Comprueba accesibilidad de color (WCAG 2.1) y coherencia de los tokens de los cuatro temas. */

const css = fs.readFileSync(path.join(ROOT_DIR, 'app', 'web', 'src', 'styles', 'tokens.css'), 'utf8');

function block(startMarker: string, endMarker: string): string {
  const start = css.indexOf(startMarker);
  const end = css.indexOf(endMarker);
  assert.ok(start >= 0 && end > start, `faltan marcadores ${startMarker}`);
  return css.slice(start, end);
}

function vars(source: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of source.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) map.set(m[1]!, m[2]!.trim());
  return map;
}

function luminance(hex: string): number {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1! + 0.05) / (l2! + 0.05);
}

const light = vars(css.slice(css.indexOf("[data-theme='mixed'] {"), css.indexOf('/* @dark-start */')));
const dark = vars(block('/* @dark-start */', '/* @dark-end */'));
const darkSystem = vars(block('/* @dark-system-start */', '/* @dark-system-end */'));

test('el bloque oscuro del tema "sistema" es idéntico al del tema oscuro', () => {
  assert.deepEqual([...darkSystem.entries()], [...dark.entries()]);
});

test('claro y oscuro definen los mismos tokens', () => {
  assert.deepEqual([...light.keys()].sort(), [...dark.keys()].sort());
});

for (const [name, theme] of [
  ['claro', light],
  ['oscuro', dark],
] as const) {
  test(`contraste suficiente en el tema ${name}`, () => {
    const pairs: [string, string, number][] = [
      ['text', 'bg', 7],
      ['text', 'bg-chrome', 7],
      ['text', 'surface', 7],
      ['text-muted', 'bg', 4.5],
      ['text-muted', 'bg-chrome', 4.5],
      ['text-muted', 'surface', 4.5],
      ['accent', 'bg', 4.5],
      ['accent', 'surface', 4.5],
      ['accent-text', 'accent-fill', 4.5],
      ['console-text', 'console-bg', 7],
      ['danger', 'surface', 4.5],
      ['warning', 'bg', 3],
      ['success', 'bg', 3],
    ];
    for (const [fg, bg, min] of pairs) {
      const ratio = contrast(theme.get(fg)!, theme.get(bg)!);
      assert.ok(ratio >= min, `${fg} sobre ${bg}: ${ratio.toFixed(2)} < ${min}`);
    }
  });
}
