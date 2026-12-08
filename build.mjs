// Build: `node build.mjs` → public/ (website for Vercel) and dist-artifact/index.html (single-file demo).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';

const shell = readFileSync('src/index.html', 'utf8');
const only = process.argv[2];

if (only !== 'artifact') {
  mkdirSync('public', { recursive: true });
  await build({ entryPoints: ['src/entry-web.js'], bundle: true, format: 'esm', minify: true, target: 'es2020', outfile: 'public/app.js', legalComments: 'none' });
  const head = `<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon-192.png"><link rel="apple-touch-icon" href="/icon-512.png"><meta name="apple-mobile-web-app-capable" content="yes">`;
  writeFileSync('public/index.html', shell.replace('<!--HEAD-->', head).replace('<!--SCRIPT-->', '<script src="/config.js"></script><script type="module" src="/app.js"></script>'));
  // Browser config: taken from Vercel env vars at build time if present, else from an existing public/config.js.
  if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
    writeFileSync('public/config.js', `window.SWARALIPI_CONFIG = ${JSON.stringify({ supabaseUrl: process.env.SUPABASE_URL, supabaseAnonKey: process.env.SUPABASE_ANON_KEY })};\n`);
  } else if (!existsSync('public/config.js')) copyFileSync('config.example.js', 'public/config.js');
  console.log('built public/');
}
if (only !== 'web') {
  mkdirSync('dist-artifact', { recursive: true });
  const r = await build({ entryPoints: ['src/entry-artifact.js'], bundle: true, format: 'iife', minify: true, target: 'es2020', write: false, legalComments: 'none' });
  const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  writeFileSync('dist-artifact/index.html', shell.replace('<!--HEAD-->', '').replace('<!--SCRIPT-->', `<script>${js}</script>`));
  console.log('built dist-artifact/index.html', Math.round(js.length / 1024) + ' KB js');
}
