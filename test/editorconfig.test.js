'use strict';
// Differential test: our fs-free resolver vs the reference `editorconfig` package (the one js-beautify's CLI uses).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const reference = require('editorconfig');
const ours = require('../src/editorconfig');

const KEYS = ['indent_style', 'indent_size', 'tab_width', 'end_of_line', 'insert_final_newline', 'max_line_length', 'trim_trailing_whitespace'];
const read = async p => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return undefined; } };

function tree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-ec-'));
  const W = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  W('.editorconfig', [
    'root = true', '', '[*]', 'indent_style = space', 'indent_size = 4', 'end_of_line = lf', 'insert_final_newline = true',
    '', '# comment', '[*.{js,jsx}]', 'indent_size = 2', '', '[Makefile]', 'indent_style = tab',
    '', '[lib/**.js]', 'indent_style = tab', 'tab_width = 8', '', '[{package.json,.travis.yml}]', 'indent_size = 2',
    '', '[*.md]', 'max_line_length = off', 'trim_trailing_whitespace = false', '', '[/top.css]', 'indent_size = 3',
    '', '[file[0-9].txt]', 'indent_size = 5', '', '[v{1..3}.html]', 'indent_size = 6', '', '[*.CSS]', 'end_of_line = CRLF'
  ].join('\n'));
  W('sub/.editorconfig', '[*.js]\nindent_size = 8\nmax_line_length = 100\n\n[deep/*.css]\nindent_size = tab\n');
  W('sub/x/.editorconfig', '; ini comment\n[*]\ninsert_final_newline = false\n');
  return root;
}

const FILES = ['a.js', 'a.jsx', 'a.py', 'Makefile', 'lib/a.js', 'lib/x/y/z.js', 'package.json', 'sub/package.json',
  '.travis.yml', 'README.md', 'top.css', 'sub/top.css', 'file1.txt', 'filex.txt', 'v2.html', 'v4.html', 'a.CSS',
  'sub/a.js', 'sub/x/a.js', 'sub/x/a.css', 'sub/deep/a.css', 'sub/x/deep/a.css', 'sub/x/y/q.md'];

test('same properties as the reference editorconfig package on 23 paths', async () => {
  const root = tree();
  for (const f of FILES) {
    const abs = path.join(root, f);
    const want = await reference.parse(abs);
    const got = await ours.resolve(abs.replace(/\\/g, '/'), read);
    const pick = o => Object.fromEntries(KEYS.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
    assert.deepStrictEqual(pick(got), pick(want), f);
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('no .editorconfig at all → no properties', async () => {
  const got = await ours.resolve('/nowhere/at/all/a.js', async () => undefined);
  assert.deepStrictEqual(got, {});
});
