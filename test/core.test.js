'use strict';
const test = require('node:test');
const assert = require('node:assert');
const core = require('../src/core');
const original = require('old-beautify'); // js-beautify 1.10.0, what the original Beautify 1.5.0 ships

const fmt = (type, text, opts = {}, partial = false, lang, file) => core.format(type, text, opts, partial, lang, file);

// Upstream issues that come from the bundled js-beautify 1.10.0: broken there, right here.
const ENGINE = [
  ['#401 #402 #411 #415 optional chaining / nullish', 'js', 'const v=a?.b??c;x?.[0]?.();', 'const v = a?.b ?? c;\nx?.[0]?.();'],
  ['#410 logical assignment', 'js', 'a&&=b;c||=d;e??=f;', 'a &&= b;\nc ||= d;\ne ??= f;'],
  ['#private class fields', 'js', 'class A{#p=1;static #q(){return this.#p}}', 'class A {\n    #p = 1;\n    static #q() {\n        return this.#p\n    }\n}'],
  ['numeric separators', 'js', 'const n=1_000_000;', 'const n = 1_000_000;'],
  ['#395 String.raw tagged template', 'js', 'const r=String.raw`a${b}`;', 'const r = String.raw`a${b}`;'],
  ['#408 Tailwind variants in @apply', 'css', '.a{@apply hover:bg-red-500 md:p-4;}', '.a {\n    @apply hover:bg-red-500 md:p-4;\n}']
];
for (const [name, type, input, want] of ENGINE) {
  test(`engine: ${name}`, () => {
    assert.strictEqual(fmt(type, input), want);
    assert.notStrictEqual(original[type](input, {}), want, 'the original gets this wrong');
  });
}

test('#405 JSX in javascriptreact (and .jsx files) is formatted with e4x', () => {
  const src = 'const App=()=>{return <div className="a"><p>hi</p></div>}';
  const want = 'const App = () => {\n    return <div className="a"><p>hi</p></div>\n}';
  assert.strictEqual(fmt('js', src, {}, false, 'javascriptreact', '/p/a.jsx'), want);
  assert.strictEqual(fmt('js', src, {}, false, 'javascript', '/p/a.jsx'), want);
  assert.notStrictEqual(original.js(src, {}), want);
  // plain JS: comparisons unaffected by e4x
  assert.strictEqual(fmt('js', 'if(a<b&&c>d){x()}', {}, false, 'javascriptreact'), 'if (a < b && c > d) {\n    x()\n}');
  // e4x: false in the config wins
  assert.notStrictEqual(fmt('js', src, { e4x: false }, false, 'javascriptreact'), want);
});

test('#374 beautify ignore:start / ignore:end regions are kept', () => {
  const src = '/* beautify ignore:start */\nconst   keep  =  1;\n/* beautify ignore:end */\nconst   y=2;';
  assert.strictEqual(fmt('js', src), '/* beautify ignore:start */\nconst   keep  =  1;\n/* beautify ignore:end */\nconst y = 2;');
});

test('selection: keeps its indentation, no final newline even when files.insertFinalNewline is on', () => {
  assert.strictEqual(fmt('js', '        if(a){b()}\n', { end_with_newline: true }, true), '        if (a) {\n            b()\n        }');
  assert.strictEqual(fmt('css', '    a{b:c}', { end_with_newline: true }, true), '    a {\n        b: c\n    }');
  assert.strictEqual(fmt('html', '  <div><p>x</p></div>', { indent_size: 2, end_with_newline: true }, true), '  <div>\n    <p>x</p>\n  </div>');
});

test('template strings inside an indented selection are left intact', () => {
  assert.strictEqual(fmt('js', '    const s=`x\ny`;', {}, true), '    const s = `x\ny`;');
});

test('optionsFromVSCode: files.insertFinalNewline is honoured (the original read a key that does not exist)', () => {
  const o = core.optionsFromVSCode({ insertSpaces: true, tabSize: 2 }, { files: { insertFinalNewline: true } }, 'js', '\n');
  assert.deepStrictEqual(o, { indent_with_tabs: false, indent_char: ' ', indent_size: 2, end_with_newline: true, eol: '\n' });
  assert.strictEqual(fmt('js', 'a=1', o), 'a = 1\n');
  // the original's lookup: config.files.insertFinalNewLine → always undefined
  assert.strictEqual(({ insertFinalNewline: true }).insertFinalNewLine, undefined);
});

test('optionsFromVSCode: tabs use a tab character; CRLF documents keep CRLF', () => {
  const o = core.optionsFromVSCode({ insertSpaces: false, tabSize: 4 }, {}, 'js', '\r\n');
  assert.strictEqual(o.indent_char, '\t');
  assert.strictEqual(fmt('js', 'if(a){b()}', o), 'if (a) {\r\n\tb()\r\n}');
});

test('optionsFromVSCode: html.format settings are passed on', () => {
  const o = core.optionsFromVSCode({ insertSpaces: true, tabSize: 2 }, { html: { format: {
    wrapAttributes: 'force-aligned', wrapLineLength: 80, unformatted: 'pre, code', contentUnformatted: 'textarea',
    extraLiners: 'head,body', indentInnerHtml: true, endWithNewline: false, templating: true, maxPreserveNewLines: null
  } } }, 'html', '\n');
  assert.strictEqual(o.wrap_attributes, 'force-aligned');
  assert.strictEqual(o.wrap_line_length, 80);
  assert.deepStrictEqual(o.unformatted, ['pre', 'code']);
  assert.deepStrictEqual(o.content_unformatted, ['textarea']);
  assert.deepStrictEqual(o.extra_liners, ['head', 'body']);
  assert.deepStrictEqual(o.templating, ['auto']);
  assert.ok(!('max_preserve_newlines' in o));
});

test('Django / Jinja tags in HTML are indented as blocks with templating', () => {
  const src = '<div>{% if x %}\n<p>a</p>\n{% else %}\n<span>b</span>\n{% endif %}</div>';
  const out = fmt('html', src, { templating: ['django'] });
  assert.match(out, /\{% if x %\}/);
  assert.ok(!out.includes('{ %'), out);
});

test('parseRc: real JSONC (multi-line comments, // in strings, trailing commas)', () => {
  const rc = '{\n  /* indent\n     settings */\n  "indent_size": 2, // two\n  "url": "http://x//y",\n  "html": {"wrap_line_length": 80,},\n}';
  assert.deepStrictEqual(core.parseRc(rc), { indent_size: 2, url: 'http://x//y', html: { wrap_line_length: 80 } });
  // the original's comment stripper: single-line block comments only → JSON.parse throws
  const dropComments = t => t.replace(/\/\*.*\*\//g, '').replace(/("(?:[^\\"\r\n]|\\")*?")|(?:\/\/.*(?=[\r\n]|$))/g, (_, s) => s || '');
  assert.throws(() => JSON.parse(dropComments(rc)));
  assert.throws(() => core.parseRc('{"a": }'), /at offset/);
  assert.throws(() => core.parseRc('[1]'), /object/);
});

test('mergeOpts: top level + the section of the type, allowed_file_extensions dropped', () => {
  const rc = { indent_size: 2, js: { indent_size: 4, allowed_file_extensions: ['js'] }, css: { newline_between_rules: false } };
  assert.deepStrictEqual(core.mergeOpts(rc, 'js'), { indent_size: 4 });
  assert.deepStrictEqual(core.mergeOpts(rc, 'css'), { indent_size: 2, newline_between_rules: false });
  assert.deepStrictEqual(core.mergeOpts(rc, 'html'), { indent_size: 2 });
});

test('isIgnored: globs on the workspace-relative path, Windows separators too', () => {
  assert.ok(core.isIgnored('dist/app.min.js', ['dist/**']));
  assert.ok(core.isIgnored('dist\\app.min.js', ['dist/**']), 'Windows path');
  assert.ok(core.isIgnored('src/a.min.js', '**/*.min.js'), 'single string');
  assert.ok(core.isIgnored('.vscode/settings.json', ['**/settings.json']), 'dot folders');
  assert.ok(!core.isIgnored('src/a.js', ['dist/**']));
  assert.ok(!core.isIgnored('src/a.js', []));
  assert.ok(!core.isIgnored('src/a.js', undefined));
});

test('selectorsFor: default mapping, arrays, objects, null turns a type off', () => {
  const d = core.selectorsFor(undefined);
  assert.deepStrictEqual(d.css, [{ language: 'css' }, { language: 'less' }, { language: 'scss' }]);
  assert.ok(d.js.some(s => s.language === 'javascriptreact'));
  assert.ok(d.js.some(s => s.pattern === '**/{.jshintrc,.jsbeautifyrc}'));
  const c = core.selectorsFor({ js: { type: ['javascript'], ext: ['es6', 'mjs'] }, css: null, html: ['vue'] });
  assert.deepStrictEqual(c.js, [{ language: 'javascript' }, { pattern: '**/*.{es6,mjs}' }]);
  assert.strictEqual(c.css, undefined);
  assert.deepStrictEqual(c.html, [{ language: 'vue' }]);
  assert.strictEqual(core.typeFor(c, 'plaintext', '/p/x.mjs'), 'js');
  assert.strictEqual(core.typeFor(c, 'vue', '/p/x.vue'), 'html');
  assert.strictEqual(core.typeFor(c, 'css', '/p/x.css'), undefined);
});

test('guessType for unmapped files', () => {
  assert.strictEqual(core.guessType('vue', 'a.vue'), 'html');
  assert.strictEqual(core.guessType('plaintext', 'a.scss'), 'css');
  assert.strictEqual(core.guessType('plaintext', 'a.mjs'), 'js');
  assert.strictEqual(core.guessType('plaintext', 'README'), undefined);
});

test('unknown type is an error, not a silent no-op', () => {
  assert.throws(() => fmt('ts', 'x'), /unknown beautifier type/);
});

// The original's own regression fixtures (test/issues), run against the engine with their .jsbeautifyrc.
const fs = require('fs');
const path = require('path');
for (const f of fs.readdirSync(path.join(__dirname, 'issues'))) {
  const issue = require('./issues/' + f);
  test(`upstream fixture #${f.split('.')[0]}`, () => {
    const type = issue.extension === 'js' ? 'js' : issue.extension === 'html' ? 'html' : 'css';
    const rc = issue.beautifySetting || (issue.codeSetting && issue.codeSetting['beautify.config']) || {};
    const opts = core.mergeOpts(rc, type);
    assert.strictEqual(fmt(type, issue.input, opts), issue.expected);
  });
}

test('HTML: <!-- beautify ignore:start/end --> regions are kept as they are', () => {
  const p = '<div>\n<!-- beautify ignore:start -->\n<p>   keep   </p>\n<!-- beautify ignore:end -->\n<p>x</p></div>';
  assert.ok(fmt('html', p).includes('<p>   keep   </p>'));
});

test('#331 attribute selectors survive space_around_combinator', () => {
  const src = '[data-observed~="true"]{a:b}a>b{c:d}[lang|=en] , [href^="http"]+p{e:f}';
  const out = fmt('css', src, { space_around_combinator: true });
  assert.ok(out.includes('[data-observed~="true"]'), out);
  assert.ok(out.includes('[lang|=en]') && out.includes('[href^="http"] + p'), out);
  assert.ok(out.includes('a > b'), 'combinators still spaced');
  assert.ok(original.css(src, { space_around_combinator: true }).includes('~ ='), 'the original breaks it');
  // a stylesheet that already contains the placeholder text
  assert.ok(fmt('css', '/* bm0x */[a*="b"]{c:d}', { space_around_combinator: true }).includes('[a*="b"]'));
});
