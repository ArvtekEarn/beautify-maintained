'use strict';
const vscode = require('vscode');
const core = require('./core');
const paths = require('./paths');
const { resolveOptions, ConfigError } = require('./resolve');

const SELF = 'arvtekearn.beautify-maintained';
const ORIGINAL = 'HookyQR.beautify';
let output;
const log = msg => { if (output) output.appendLine(`[${new Date().toISOString()}] ${msg}`); };

// ---------- options ----------

function homeDir() {
  try {
    const env = typeof process !== 'undefined' && process.env;
    const h = env && (env.HOME || env.USERPROFILE);
    return h ? vscode.Uri.file(h) : undefined;
  } catch (e) { return undefined; }
}

function workspaceFolderOf(doc) {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || !folders.length) return;
  if (doc.isUntitled) return folders[0];
  return vscode.workspace.getWorkspaceFolder(doc.uri);
}

function vscodeConfig(doc) {
  const c = vscode.workspace.getConfiguration(undefined, { uri: doc.uri, languageId: doc.languageId });
  return {
    files: { insertFinalNewline: c.get('files.insertFinalNewline') },
    javascript: { format: {
      insertSpaceAfterFunctionKeywordForAnonymousFunctions: c.get('javascript.format.insertSpaceAfterFunctionKeywordForAnonymousFunctions'),
      insertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis: c.get('javascript.format.insertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis')
    } },
    html: { format: c.get('html.format') || {} }
  };
}

async function optionsFor(doc, type, formattingOptions) {
  const folder = workspaceFolderOf(doc);
  const base = folder ? folder.uri : doc.uri;
  const home = homeDir();
  const homeRc = home ? paths.join(home.path, '.jsbeautifyrc') : undefined;
  const read = async p => {
    const uri = p === homeRc ? vscode.Uri.joinPath(home, '.jsbeautifyrc') : base.with({ path: p, query: '', fragment: '' });
    try {
      return new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
    } catch (e) {
      return undefined;
    }
  };
  let editorOpts = formattingOptions;
  if (!editorOpts) {
    const ed = vscode.window.visibleTextEditors.find(e => e.document === doc);
    editorOpts = ed ? ed.options : vscode.workspace.getConfiguration('editor', doc);
  }
  const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const res = await resolveOptions({
    file: doc.isUntitled ? undefined : doc.uri.path,
    root: folder ? folder.uri.path : undefined,
    type,
    base: core.optionsFromVSCode(editorOpts, vscodeConfig(doc), type, eol),
    setting: vscode.workspace.getConfiguration('beautify', doc.uri).get('config'),
    home: home && (doc.uri.scheme === 'file' || doc.isUntitled || base.scheme === 'file') ? home.path : undefined,
    read
  });
  log(`${doc.uri.toString(true)} [${type}] options from ${res.source}`);
  return res.options;
}

// ---------- selectors ----------

function languageSetting() {
  const c = vscode.workspace.getConfiguration('beautify');
  let cfg = c.get('language');
  // the deprecated beautify.JSFiles / CSSFiles / HTMLFiles settings still work, as in the original
  const js = c.get('JSFiles'), css = c.get('CSSFiles'), html = c.get('HTMLFiles');
  if (js || css || html) {
    cfg = {};
    if (js) cfg.js = { ext: js };
    if (css) cfg.css = { ext: css };
    if (html) cfg.html = { ext: html };
  }
  return cfg;
}

let selectors = core.selectorsFor(languageSetting());

function typeOf(doc) {
  for (const t of core.TYPES) {
    if ((selectors[t] || []).length && vscode.languages.match(selectors[t], doc) > 0) return t;
  }
}

// ---------- formatting ----------

const fullRange = doc => doc.validateRange(new vscode.Range(0, 0, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER));

/** Whole lines (upstream #106), without the line after a selection that ends at column 0. */
function extendRange(doc, rng) {
  let endLine = rng.end.line;
  if (rng.end.character === 0 && endLine > rng.start.line) endLine--;
  return doc.validateRange(new vscode.Range(rng.start.line, 0, endLine, Number.MAX_SAFE_INTEGER));
}

function report(e) {
  if (e instanceof ConfigError) {
    log(`config error: ${e.message}`);
    vscode.window.showWarningMessage(`Beautify: ${e.message}. Nothing was formatted.`);
  } else {
    log(`error: ${e && e.stack || e}`);
    vscode.window.showWarningMessage(`Beautify: ${e && e.message || e}`);
  }
}

async function formatRanges(doc, ranges, type, formattingOptions, partial) {
  const opts = await optionsFor(doc, type, formattingOptions);
  return ranges.map(r => core.format(type, doc.getText(r), opts, partial, doc.languageId, doc.fileName));
}

function ignored(doc) {
  const folder = workspaceFolderOf(doc);
  let rel = doc.uri.path;
  if (folder) {
    const inside = paths.relativeInside(folder.uri.path, doc.uri.path);
    if (inside !== undefined) rel = inside;
  }
  const globs = vscode.workspace.getConfiguration('beautify', doc.uri).get('ignore');
  return !doc.isUntitled && core.isIgnored(rel, globs);
}

function provider(type) {
  return {
    async provideDocumentFormattingEdits(doc, options) {
      if (ignored(doc)) { log(`${doc.uri.toString(true)} skipped: beautify.ignore`); return []; }
      try {
        const rng = fullRange(doc);
        const [text] = await formatRanges(doc, [rng], type, options, false);
        return text === doc.getText() ? [] : [vscode.TextEdit.replace(rng, text)];
      } catch (e) { report(e); return []; }
    },
    async provideDocumentRangeFormattingEdits(doc, range, options) {
      if (ignored(doc)) return [];
      try {
        const rng = extendRange(doc, range);
        const [text] = await formatRanges(doc, [rng], type, options, true);
        return text === doc.getText(rng) ? [] : [vscode.TextEdit.replace(rng, text)];
      } catch (e) { report(e); return []; }
    }
  };
}

let registrations = [];
function registerProviders() {
  registrations.forEach(d => d.dispose());
  registrations = [];
  selectors = core.selectorsFor(languageSetting());
  for (const t of core.TYPES) {
    const sel = selectors[t];
    if (!sel || !sel.length) continue;
    const p = provider(t);
    registrations.push(vscode.languages.registerDocumentFormattingEditProvider(sel, p));
    registrations.push(vscode.languages.registerDocumentRangeFormattingEditProvider(sel, p));
  }
}

async function pickType(doc) {
  const t = typeOf(doc) || core.guessType(doc.languageId, doc.fileName);
  if (t) return t;
  const choice = await vscode.window.showQuickPick([
    { label: 'JS', description: 'JavaScript and JSON' },
    { label: 'CSS', description: 'CSS, SCSS and Less' },
    { label: 'HTML', description: 'HTML and templates' }
  ], { matchOnDescription: true, placeHolder: 'Beautify could not tell the type of this file: choose one' });
  return choice && choice.label.toLowerCase();
}

async function formatActive(ranged) {
  const ed = vscode.window.activeTextEditor;
  if (!ed) return;
  const doc = ed.document;
  const type = await pickType(doc);
  if (!type) return;
  let ranges = [];
  if (ranged) ranges = ed.selections.filter(s => !s.isEmpty).map(s => extendRange(doc, s));
  const partial = ranges.length > 0;
  if (!partial) ranges = [fullRange(doc)];
  try {
    const texts = await formatRanges(doc, ranges, type, ed.options, partial);
    await ed.edit(b => ranges.forEach((r, i) => b.replace(r, texts[i])));
  } catch (e) { report(e); }
}

// ---------- default formatter ----------

async function setDefaultFormatter() {
  const ed = vscode.window.activeTextEditor;
  const lang = ed && ed.document.languageId;
  const items = [];
  if (lang) items.push({ label: `Only for ${lang}`, lang });
  items.push({ label: 'For all languages Beautify formats', lang: '*' });
  const which = await vscode.window.showQuickPick(items, { placeHolder: 'Make Beautify (Maintained) the default formatter' });
  if (!which) return;
  const where = await vscode.window.showQuickPick([
    { label: 'User settings', target: vscode.ConfigurationTarget.Global },
    ...(vscode.workspace.workspaceFolders ? [{ label: 'Workspace settings', target: vscode.ConfigurationTarget.Workspace }] : [])
  ], { placeHolder: 'Where?' });
  if (!where) return;
  const langs = which.lang === '*' ? defaultLanguages() : [which.lang];
  for (const l of langs) {
    await vscode.workspace.getConfiguration(undefined, { languageId: l }).update('editor.defaultFormatter', SELF, where.target, true);
  }
  vscode.window.showInformationMessage(`Beautify (Maintained) is now the default formatter for ${langs.join(', ')}.`);
}

function defaultLanguages() {
  const out = [];
  for (const t of core.TYPES) for (const s of selectors[t] || []) if (s.language && !out.includes(s.language)) out.push(s.language);
  return out;
}

/** Every editor.defaultFormatter set to the original (global, workspace, per language). */
function originalDefaults() {
  const found = [];
  const c = vscode.workspace.getConfiguration();
  const scopes = [['globalValue', vscode.ConfigurationTarget.Global], ['workspaceValue', vscode.ConfigurationTarget.Workspace]];
  const i = c.inspect('editor.defaultFormatter');
  for (const [k, target] of scopes) if (i && i[k] === ORIGINAL) found.push({ lang: undefined, target });
  const langs = new Set(defaultLanguages());
  for (const k of ['javascript', 'javascriptreact', 'typescript', 'json', 'jsonc', 'css', 'scss', 'less', 'html', 'htm',
    'django-html', 'jinja-html', 'handlebars', 'vue', 'php', 'xml', 'markdown']) langs.add(k);
  for (const l of langs) {
    const li = vscode.workspace.getConfiguration(undefined, { languageId: l }).inspect('editor.defaultFormatter');
    if (!li) continue;
    for (const [k, target] of [['globalLanguageValue', vscode.ConfigurationTarget.Global], ['workspaceLanguageValue', vscode.ConfigurationTarget.Workspace]]) {
      if (li[k] === ORIGINAL) found.push({ lang: l, target });
    }
  }
  return found;
}

async function migrateDefaults(quiet) {
  const found = originalDefaults();
  for (const f of found) {
    const c = f.lang ? vscode.workspace.getConfiguration(undefined, { languageId: f.lang }) : vscode.workspace.getConfiguration();
    await c.update('editor.defaultFormatter', SELF, f.target, !!f.lang);
  }
  if (!quiet || found.length) {
    vscode.window.showInformationMessage(found.length
      ? `Beautify (Maintained): switched ${found.length} "editor.defaultFormatter" setting(s) from the original Beautify.`
      : 'Beautify (Maintained): no setting points to the original Beautify.');
  }
  return found.length;
}

async function firstRunNotice(context) {
  const KEY = 'beautify-maintained.noticeShown';
  if (context.globalState.get(KEY)) return;
  const found = originalDefaults();
  const original = vscode.extensions.getExtension(ORIGINAL);
  if (!found.length && !original) return;
  await context.globalState.update(KEY, true);
  const msg = found.length
    ? `Beautify (Maintained): ${found.length} setting(s) still use the original Beautify (deprecated) as default formatter. Switch them?`
    : 'Beautify (Maintained): the original Beautify is installed too. Disable it to avoid two formatters for the same files.';
  const actions = found.length ? ['Switch', 'Not now'] : ['Show extension', 'Not now'];
  const c = await vscode.window.showInformationMessage(msg, ...actions);
  if (c === 'Switch') await migrateDefaults(false);
  if (c === 'Show extension') vscode.commands.executeCommand('workbench.extensions.search', `@installed ${ORIGINAL}`);
}

// ---------- activation ----------

function activate(context) {
  output = vscode.window.createOutputChannel('Beautify');
  const sub = context.subscriptions;
  sub.push(output);
  const cmd = (id, fn) => {
    try { sub.push(vscode.commands.registerCommand(id, fn)); } catch (e) { /* id taken (original installed) */ }
  };
  cmd('beautify-maintained.beautify', () => formatActive(true));
  cmd('beautify-maintained.beautifyFile', () => formatActive(false));
  cmd('beautify-maintained.setDefaultFormatter', setDefaultFormatter);
  cmd('beautify-maintained.migrateDefaultFormatter', () => migrateDefaults(false));
  cmd('beautify-maintained.showOutput', () => output.show());
  // the original's command ids, so existing keybindings keep working once the original is uninstalled
  if (!vscode.extensions.getExtension(ORIGINAL)) {
    cmd('HookyQR.beautify', () => formatActive(true));
    cmd('HookyQR.beautifyFile', () => formatActive(false));
  }
  registerProviders();
  sub.push({ dispose: () => registrations.forEach(d => d.dispose()) });
  sub.push(vscode.workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('beautify.language') || e.affectsConfiguration('beautify.JSFiles') ||
      e.affectsConfiguration('beautify.CSSFiles') || e.affectsConfiguration('beautify.HTMLFiles')) registerProviders();
  }));
  firstRunNotice(context).catch(e => log(`notice: ${e}`));
  log('activated');
}

function deactivate() {}

module.exports = { activate, deactivate };
