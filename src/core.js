'use strict';
// Pure logic, no `vscode` import: unit-tested in Node (test/*.test.js) and bundled for desktop and the web.
const beautify = require('js-beautify');
const jsonc = require('jsonc-parser');
const { minimatch } = require('minimatch');

const TYPES = ['js', 'css', 'html'];

// Same default mapping as the original 1.5.0, plus javascriptreact (JSX, formatted with e4x) and the
// template languages VS Code ships for Django / Jinja / Handlebars (js-beautify knows their tags since 1.14).
const DEFAULT_LANGUAGES = {
  js: { type: ['javascript', 'javascriptreact', 'json', 'jsonc'], filename: ['.jshintrc', '.jsbeautifyrc'] },
  css: ['css', 'less', 'scss'],
  html: ['htm', 'html', 'django-html', 'jinja-html', 'handlebars']
};

/** Language ids that get js-beautify's e4x (JSX) mode unless the config says otherwise. */
const JSX_LANGUAGES = new Set(['javascriptreact']);
const JSX_EXTENSIONS = /\.jsx$/i;

/** .jsbeautifyrc text → object. Real JSONC (block comments over several lines, trailing commas);
 *  the original's regex broke on multi-line comments and on '/*' inside strings. Throws on a syntax error. */
function parseRc(text) {
  const errors = [];
  const out = jsonc.parse(text, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) {
    const e = errors[0];
    throw new Error(`${jsonc.printParseErrorCode(e.error)} at offset ${e.offset}`);
  }
  if (out === null || typeof out !== 'object' || Array.isArray(out)) throw new Error('expected an object');
  return out;
}

/** Top-level options + the `js` / `css` / `html` section for this type (js-beautify's own rule). */
function mergeOpts(opts, kind) {
  const fin = {};
  for (const a in opts) if (!TYPES.includes(a)) fin[a] = opts[a];
  if (opts && typeof opts[kind] === 'object' && opts[kind]) {
    for (const b in opts[kind]) if (b !== 'allowed_file_extensions') fin[b] = opts[kind][b];
  }
  return fin;
}

const splitList = v => (typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : v);

/**
 * Options taken from VS Code settings, as the original did, with its bugs fixed:
 * - `files.insertFinalNewline` (the original read `insertFinalNewLine`, which does not exist: never applied)
 * - the document's real line ending instead of `files.eol` ("auto" is not an end of line)
 * - indent_char follows insertSpaces (the original always sent ' ' even with tabs)
 * - html.format.contentUnformatted / templating / wrapAttributesIndentSize / unformattedContentDelimiter passed on
 * @param {{insertSpaces?: boolean, tabSize?: number}} editor
 * @param {{files?: object, javascript?: object, html?: object}} cfg VS Code configuration sections
 */
function optionsFromVSCode(editor, cfg, type, eol) {
  const files = cfg.files || {};
  const jsf = (cfg.javascript && cfg.javascript.format) || {};
  const tabs = editor.insertSpaces === undefined ? true : !editor.insertSpaces;
  const o = {
    indent_with_tabs: tabs,
    indent_char: tabs ? '\t' : ' ',
    end_with_newline: files.insertFinalNewline === true,
    eol: eol || '\n'
  };
  if (typeof editor.tabSize === 'number') o.indent_size = editor.tabSize;
  if (typeof jsf.insertSpaceAfterFunctionKeywordForAnonymousFunctions === 'boolean')
    o.space_after_anon_function = jsf.insertSpaceAfterFunctionKeywordForAnonymousFunctions;
  if (typeof jsf.insertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis === 'boolean')
    o.space_in_paren = jsf.insertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis;
  if (type === 'html') {
    const h = (cfg.html && cfg.html.format) || {};
    const map = {
      endWithNewline: 'end_with_newline', indentHandlebars: 'indent_handlebars', indentInnerHtml: 'indent_inner_html',
      maxPreserveNewLines: 'max_preserve_newlines', preserveNewLines: 'preserve_newlines',
      wrapAttributes: 'wrap_attributes', wrapLineLength: 'wrap_line_length',
      wrapAttributesIndentSize: 'wrap_attributes_indent_size', unformattedContentDelimiter: 'unformatted_content_delimiter'
    };
    for (const k in map) if (h[k] !== undefined && h[k] !== null) o[map[k]] = h[k];
    if (o.end_with_newline !== true) o.end_with_newline = files.insertFinalNewline === true || h.endWithNewline === true;
    for (const [k, to] of [['extraLiners', 'extra_liners'], ['unformatted', 'unformatted'], ['contentUnformatted', 'content_unformatted']]) {
      if (typeof h[k] === 'string') o[to] = splitList(h[k]);
    }
    if (h.templating === true) o.templating = ['auto'];
  }
  return o;
}

/** .editorconfig properties → js-beautify options (same rules as js-beautify's own CLI). */
function applyEditorconfig(ec, config) {
  if (!ec) return config;
  if (ec.indent_style === 'tab') { config.indent_with_tabs = true; config.indent_char = '\t'; }
  else if (ec.indent_style === 'space') { config.indent_with_tabs = false; config.indent_char = ' '; }
  const size = ec.indent_size === 'tab' ? ec.tab_width : ec.indent_size;
  if (size !== undefined && size !== 'tab' && !isNaN(parseInt(size, 10))) config.indent_size = parseInt(size, 10);
  if (ec.max_line_length !== undefined) {
    config.wrap_line_length = ec.max_line_length === 'off' ? 0 : parseInt(ec.max_line_length, 10) || 0;
  }
  if (ec.insert_final_newline === true || ec.insert_final_newline === 'true') config.end_with_newline = true;
  else if (ec.insert_final_newline === false || ec.insert_final_newline === 'false') config.end_with_newline = false;
  const eol = { cr: '\r', lf: '\n', crlf: '\r\n' }[String(ec.end_of_line || '').toLowerCase()];
  if (eol) config.eol = eol;
  return config;
}

/**
 * Format text. `partial` = a selection: no final newline added (js-beautify keeps the selection's base indent).
 * @returns {string}
 */
function format(type, text, opts, partial, languageId, fileName) {
  if (!TYPES.includes(type)) throw new Error(`unknown beautifier type "${type}"`);
  const o = Object.assign({}, opts);
  if (type === 'js' && o.e4x === undefined && (JSX_LANGUAGES.has(languageId) || JSX_EXTENSIONS.test(fileName || ''))) o.e4x = true;
  if (partial) o.end_with_newline = false;
  if (type === 'css' && o.space_around_combinator) return shieldAttributes(text, t => beautify.css(t, o));
  if (o.indent_size === 'tab') delete o.indent_size;
  return beautify[type](text, o);
}

/**
 * js-beautify (1.10 to 2.0.3) splits `~=` `|=` `^=` `$=` `*=` inside attribute selectors when space_around_combinator
 * is on: `[data-x~="a"]` → `[data-x ~ ="a"]`, invalid CSS (upstream #331). Attribute selectors are swapped for
 * placeholders that the beautifier leaves alone, then put back.
 */
function shieldAttributes(text, run) {
  let nonce = 0;
  while (text.includes(`bm${nonce}x`)) nonce++;
  const saved = [];
  const masked = text.replace(/\[[^\]\n{};]*[~|^$*]=[^\]\n{};]*\]/g, m => {
    saved.push(m);
    return `[bm${nonce}x${saved.length - 1}]`;
  });
  if (!saved.length) return run(text);
  const re = new RegExp(`\\[bm${nonce}x(\\d+)\\]`, 'g');
  return run(masked).replace(re, (_, i) => saved[+i]);
}

/** `beautify.ignore` globs against the path relative to the workspace folder (forward slashes, also on Windows). */
function isIgnored(relPath, globs) {
  if (!globs) return false;
  if (!Array.isArray(globs)) globs = [globs];
  const p = String(relPath).replace(/\\/g, '/').replace(/^\.\//, '');
  return globs.some(g => typeof g === 'string' && g && minimatch(p, g.replace(/\\/g, '/'), { dot: true }));
}

/**
 * `beautify.language` setting → document selectors per type. Same shapes as the original (array of language ids,
 * or {type, ext, filename}); `null` turns a type off. No scheme restriction, so untitled buffers, remote, virtual
 * (vscode-vfs, GitHub) and web documents work (the original was limited to file: and untitled:).
 */
function selectorsFor(languageCfg) {
  const cfg = languageCfg && typeof languageCfg === 'object' ? languageCfg : DEFAULT_LANGUAGES;
  const out = {};
  for (const a of TYPES) {
    const c = cfg[a];
    if (!c) continue;
    let sel = [];
    if (Array.isArray(c)) sel = c.filter(x => typeof x === 'string').map(language => ({ language }));
    else if (typeof c === 'object') {
      if (Array.isArray(c.type)) sel.push(...c.type.map(language => ({ language })));
      if (Array.isArray(c.ext) && c.ext.length) sel.push({ pattern: `**/*.{${c.ext.join(',')}}` });
      if (Array.isArray(c.filename) && c.filename.length) sel.push({ pattern: `**/{${c.filename.join(',')}}` });
    }
    if (sel.length) out[a] = sel;
  }
  return out;
}

/** Which type a document is, by the same selectors (used by the commands). */
function typeFor(selectors, languageId, fileName) {
  const p = String(fileName || '').replace(/\\/g, '/');
  for (const a of TYPES) {
    for (const s of selectors[a] || []) {
      if (s.language && s.language === languageId) return a;
      if (s.pattern && minimatch(p, s.pattern, { dot: true, nocase: true })) return a;
    }
  }
}

/** Fallback when the language is not mapped: guess from the language id / extension, as a user would. */
function guessType(languageId, fileName) {
  const id = String(languageId || '').toLowerCase();
  if (/^(javascript|javascriptreact|json|jsonc|json5)$/.test(id)) return 'js';
  if (/^(css|scss|less|sass)$/.test(id)) return 'css';
  if (/html|xml|vue|svelte|php|handlebars|django|jinja|ejs|erb|twig|liquid|nunjucks|razor|aspnet/.test(id)) return 'html';
  const ext = (/\.([a-z0-9]+)$/i.exec(fileName || '') || [])[1];
  if (!ext) return;
  if (/^(js|mjs|cjs|jsx|json|jsonc)$/i.test(ext)) return 'js';
  if (/^(css|scss|less)$/i.test(ext)) return 'css';
  if (/^(html?|xhtml|vue|svelte|ejs|hbs|njk|twig|jinja2?|liquid)$/i.test(ext)) return 'html';
}

module.exports = {
  TYPES, DEFAULT_LANGUAGES, parseRc, mergeOpts, optionsFromVSCode, applyEditorconfig, format,
  isIgnored, selectorsFor, typeFor, guessType
};
