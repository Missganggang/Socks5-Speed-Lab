import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(tsx?|css|html|json|md|svg)$/.test(name)) out.push(path);
  }
  return out;
}

describe('Chinese interface content', () => {
  it('contains the main Chinese labels in the web sources', () => {
    const files = [...walk('src'), ...walk('e2e'), 'index.html'];
    const source = files.filter((file) => !file.endsWith('english.test.ts')).map((file) => readFileSync(file, 'utf8')).join('\n');
    expect(source).toContain('快速 SOCKS5 测速');
    expect(source).toContain('中国版');
    expect(source).toContain('设置');
  });

  it('has no language selector or translation catalogs', () => {
    const files = walk('src').map((f) => f.replace(/\\/g, '/'));
    expect(files.filter((f) => /\/(i18n|locales?|translations?)\//i.test(f))).toEqual([]);
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).filter((d) => /i18n|intl|lingui|formatjs/i.test(d))).toEqual([]);
  });
});
