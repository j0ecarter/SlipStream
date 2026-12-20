// No network requests at runtime, including worker, font and licence files.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const base = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const text = (path) => readFile(resolve(base, path), 'utf8');
const bundle = async (entry, options = {}) =>
  (
    await build({
      absWorkingDir: base,
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: 'iife',
      target: ['chrome110', 'safari16', 'firefox115'],
      minify: true,
      legalComments: 'inline',
      ...options,
    })
  ).outputFiles[0].text;
export async function buildApp() {
  const worker = await bundle('src/worker.js');
  const js = await bundle('src/main.js', { define: { TRAINING_SOURCE: JSON.stringify(worker) } });
  const font = (await readFile(resolve(base, 'assets/inter.woff2'))).toString('base64');
  const css = (await text('src/ui/style.css')).replace('inter.woff2', 'data:font/woff2;base64,' + font);
  const credits = await Promise.all(['Three', 'Inter'].map((lib) => text('assets/' + lib + '-LICENSE.txt')));
  const html = (await text('src/index.html'))
    .replace('<!--CSS-->', () => '<style>' + css + '</style>')
    .replace('<!--JS-->', () => '<script>' + js.replace(/<\/script/gi, '<\\/script') + '</script>')
    .replace('<!--CREDITS-->', () => '<!--\n' + credits.join('\n').replaceAll('--', '- -') + '\n-->');
  await writeFile(resolve(base, 'Slipstream.html'), html);
  console.log('Built Slipstream.html (' + Math.round(Buffer.byteLength(html) / 1024) + ' KiB)');
  return html;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await buildApp();
