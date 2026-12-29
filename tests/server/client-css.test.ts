/**
 * Every Bönetider stylesheet must parse. Browsers forgive an unclosed block by swallowing every
 * rule after it, so a lost `}` (as in a merge) silently drops whole features instead of failing.
 */
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../public/');

function cssFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(full);
    return entry.name.endsWith('.css') ? [full] : [];
  });
}

describe('Bönetider stylesheets', () => {
  const files = cssFiles(root);

  it('finds the stylesheets', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files.map((file) => [path.relative(root, file), file]))('%s parses with every block closed', (_name, file) => {
    expect(() => postcss.parse(fs.readFileSync(file, 'utf8'), { from: file })).not.toThrow();
  });
});
