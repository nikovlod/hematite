// Bundles CodeMirror, KaTeX and the Hematite editor into one HTML string the app loads in a WebView.
// Run with: npm run build:editor
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const result = await build({
  entryPoints: ['editor-web/editor.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'chrome80',
  write: false
});
const script = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

// KaTeX's stylesheet points at font files. Inline the woff2 fonts and drop the heavier fallbacks,
// so the editor stays a single self-contained page that works offline.
let css = readFileSync('node_modules/katex/dist/katex.min.css', 'utf8');
css = css
  .replace(/,url\(fonts\/[^)]+\.woff\) format\("woff"\)/g, '')
  .replace(/,url\(fonts\/[^)]+\.ttf\) format\("truetype"\)/g, '')
  .replace(/url\(fonts\/([^)]+\.woff2)\)/g, (match, name) => {
    const data = readFileSync('node_modules/katex/dist/fonts/' + name).toString('base64');
    return 'url(data:font/woff2;base64,' + data + ')';
  });

const html = readFileSync('editor-web/index.html', 'utf8')
  .replace('/*KATEX_CSS*/', () => css)
  .replace('/*SCRIPT*/', () => script);
writeFileSync('src/editorHtml.js', 'export default ' + JSON.stringify(html) + ';\n');
console.log('Wrote src/editorHtml.js (' + Math.round(html.length / 1024) + ' KB)');
