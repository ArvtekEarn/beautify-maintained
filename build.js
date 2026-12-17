// Bundles src/extension.js for desktop/remote (Node) and for VS Code for the web (browser worker).
const esbuild = require('esbuild');
const common = { entryPoints: ['src/extension.js'], bundle: true, minify: true, external: ['vscode'], format: 'cjs', legalComments: 'eof', mainFields: ['module', 'main'] };
Promise.all([
  esbuild.build({ ...common, platform: 'node', target: 'node18', outfile: 'dist/extension.js' }),
  esbuild.build({ ...common, platform: 'browser', target: 'es2020', outfile: 'dist/web.js', define: { 'process.platform': '"web"' } })
]).catch(e => { console.error(e); process.exit(1); });
