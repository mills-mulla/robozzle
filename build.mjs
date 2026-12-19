import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, cp } from 'node:fs/promises';

await mkdir('dist', { recursive: true });

// Tailwind first: dist/index.html links dist/app.css.
execFileSync('node', [
  'node_modules/@tailwindcss/cli/dist/index.mjs',
  '-i', 'styles/tw.css',
  '-o', 'dist/app.css',
  '--minify',
], { stdio: 'inherit' });

await build({
  entryPoints: ['game.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  outfile: 'dist/game.js',
  minify: true,
});

// Static SEO files ship as-is (robots.txt, sitemap.xml).
for (const f of ['robots.txt', 'sitemap.xml']) await cp(f, `dist/${f}`);

// index.html references game.ts (the Bun dev server transpiles it on the fly);
// the bundle is game.js, so point the script tag at it for production.
const html = await readFile('index.html', 'utf8');
await writeFile('dist/index.html', html.replace('src="game.ts"', 'src="game.js"'));
