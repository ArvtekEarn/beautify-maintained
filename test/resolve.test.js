'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { resolveOptions, ConfigError } = require('../src/resolve');

// in-memory file system
const fsOf = files => async p => (p in files ? files[p] : undefined);
const BASE = { indent_with_tabs: false, indent_char: ' ', indent_size: 2, end_with_newline: true, eol: '\n' };
const run = (files, extra = {}) => resolveOptions(Object.assign({
  file: '/home/u/proj/src/a.js', root: '/home/u/proj', type: 'js', base: BASE, home: '/home/u', read: fsOf(files)
}, extra));

test('no config anywhere → VS Code options', async () => {
  const r = await run({});
  assert.deepStrictEqual(r.options, BASE);
  assert.strictEqual(r.source, 'VS Code settings');
});

test('.jsbeautifyrc in a parent folder inside the workspace wins, merged over the editor options (#377)', async () => {
  const r = await run({ '/home/u/proj/.jsbeautifyrc': '{"brace_style": "expand"}' });
  assert.strictEqual(r.source, '/home/u/proj/.jsbeautifyrc');
  assert.strictEqual(r.options.brace_style, 'expand');
  assert.strictEqual(r.options.indent_size, 2, 'tab size from the editor is kept (the original reset it to 4)');
});

test('the closest .jsbeautifyrc wins', async () => {
  const r = await run({ '/home/u/proj/.jsbeautifyrc': '{"indent_size": 8}', '/home/u/proj/src/.jsbeautifyrc': '{"indent_size": 3}' });
  assert.strictEqual(r.options.indent_size, 3);
});

test('beautify.config object is used when no .jsbeautifyrc is in the workspace; per-type section applies', async () => {
  const r = await run({ '/home/u/.jsbeautifyrc': '{"indent_size": 9}' }, { setting: { indent_size: 6, css: { indent_size: 1 } } });
  assert.strictEqual(r.options.indent_size, 6);
  assert.strictEqual(r.source, 'beautify.config setting');
  const c = await run({}, { type: 'css', setting: { indent_size: 6, css: { indent_size: 1 } } });
  assert.strictEqual(c.options.indent_size, 1);
});

test('beautify.config path: relative to the workspace folder, or absolute', async () => {
  const files = { '/home/u/proj/cfg/b.json': '{"indent_size": 5}', '/etc/b.json': '{"indent_size": 7}' };
  assert.strictEqual((await run(files, { setting: 'cfg/b.json' })).options.indent_size, 5);
  assert.strictEqual((await run(files, { setting: './cfg/../cfg/b.json' })).options.indent_size, 5);
  assert.strictEqual((await run(files, { setting: '/etc/b.json' })).options.indent_size, 7);
  assert.strictEqual((await run(files, { setting: 'missing.json' })).options.indent_size, 2, 'missing → defaults');
});

test('Windows: absolute beautify.config with a drive letter', async () => {
  const files = { '/c:/cfg/b.json': '{"indent_size": 5}' };
  const r = await run(files, { file: '/c:/proj/a.js', root: '/c:/proj', home: undefined, setting: 'c:\\cfg\\b.json' });
  assert.strictEqual(r.options.indent_size, 5);
});

test('.jsbeautifyrc above the workspace folder, then ~/.jsbeautifyrc', async () => {
  assert.strictEqual((await run({ '/home/.jsbeautifyrc': '{"indent_size": 11}', '/home/u/.jsbeautifyrc': '{"indent_size": 12}' })).options.indent_size, 12, '/home/u is above /home/u/proj');
  assert.strictEqual((await run({ '/home/u/.jsbeautifyrc': '{"indent_size": 12}' }, { file: '/work/p/a.js', root: '/work/p' })).options.indent_size, 12);
  assert.strictEqual((await run({}, { file: '/work/p/a.js', root: '/work/p', home: undefined })).options.indent_size, 2, 'web: no home');
});

test('untitled buffer: searched from the workspace folder', async () => {
  const r = await run({ '/home/u/proj/.jsbeautifyrc': '{"indent_size": 3}' }, { file: undefined });
  assert.strictEqual(r.options.indent_size, 3);
});

test('.editorconfig applies, .jsbeautifyrc overrides it', async () => {
  const ec = '[*]\nindent_style = tab\nend_of_line = crlf\ninsert_final_newline = false\n';
  const r = await run({ '/home/u/proj/.editorconfig': ec });
  assert.strictEqual(r.options.indent_char, '\t');
  assert.strictEqual(r.options.eol, '\r\n');
  assert.strictEqual(r.options.end_with_newline, false);
  const r2 = await run({ '/home/u/proj/.editorconfig': ec, '/home/u/proj/.jsbeautifyrc': '{"indent_with_tabs": false, "indent_char": " "}' });
  assert.strictEqual(r2.options.indent_char, ' ');
  assert.strictEqual(r2.options.eol, '\r\n');
});

test('a broken .jsbeautifyrc is reported with its path and the error position', async () => {
  await assert.rejects(run({ '/home/u/proj/.jsbeautifyrc': '{"indent_size": }' }), e => e instanceof ConfigError && /\/home\/u\/proj\/\.jsbeautifyrc: .*offset/.test(e.message));
});

test('an empty .jsbeautifyrc counts as none', async () => {
  assert.deepStrictEqual((await run({ '/home/u/proj/.jsbeautifyrc': '  \n' })).options, BASE);
});
