'use strict';
// Loads the built bundles (dist/extension.js for desktop/remote, dist/web.js for VS Code for the web) with a fake
// `vscode` module: activation registers the providers and commands, and the formatter returns the right edit.
// Catches bundling mistakes (e.g. a UMD dependency that esbuild cannot follow) that unit tests on src/ cannot see.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const Module = require('module');

function fakeVscode(log, files) {
  class Range { constructor(a, b, c, d) { this.start = { line: a, character: b }; this.end = { line: c, character: d }; } }
  const config = { 'files.insertFinalNewline': true };
  return {
    Range,
    TextEdit: { replace: (range, newText) => ({ range, newText }) },
    EndOfLine: { LF: 1, CRLF: 2 },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    Uri: { file: p => ({ path: p, scheme: 'file' }), joinPath: (u, x) => ({ path: u.path + '/' + x, scheme: u.scheme }) },
    window: { createOutputChannel: () => ({ appendLine: m => log.push(m), show() {}, dispose() {} }),
      showInformationMessage: async () => {}, showWarningMessage: async m => { log.push('WARN ' + m); }, visibleTextEditors: [] },
    commands: { registerCommand: id => { log.push('cmd ' + id); return { dispose() {} }; }, executeCommand() {} },
    languages: {
      registerDocumentFormattingEditProvider: (sel, p) => { log.providers.push([sel, p]); return { dispose() {} }; },
      registerDocumentRangeFormattingEditProvider: () => ({ dispose() {} }),
      match: () => 1
    },
    workspace: {
      workspaceFolders: [{ uri: { path: '/w', scheme: 'vscode-vfs', with(o) { return Object.assign({}, this, o); } } }],
      getWorkspaceFolder() { return this.workspaceFolders[0]; },
      getConfiguration: (section) => ({ get: k => config[section ? section + '.' + k : k], inspect: () => undefined }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
      fs: { readFile: async uri => { if (uri.path in files) return new TextEncoder().encode(files[uri.path]); throw new Error('ENOENT'); } }
    },
    extensions: { getExtension: () => undefined }
  };
}

for (const bundle of ['extension.js', 'web.js']) {
  test(`dist/${bundle}: activates, formats with a .jsbeautifyrc read through workspace.fs`, async () => {
    const log = []; log.providers = [];
    const files = { '/w/.jsbeautifyrc': '{\n /* two\n spaces */ "indent_size": 2 }' };
    const vscode = fakeVscode(log, files);
    const orig = Module._load;
    Module._load = function (r, ...a) { return r === 'vscode' ? vscode : orig.call(this, r, ...a); };
    const file = path.join(__dirname, '..', 'dist', bundle);
    delete require.cache[file];
    try {
      const ext = require(file);
      ext.activate({ subscriptions: [], globalState: { get: () => true, update: async () => {} } });
    } finally { Module._load = orig; }
    assert.ok(log.includes('cmd beautify-maintained.beautifyFile'));
    assert.strictEqual(log.providers.length, 3);
    const [, jsProvider] = log.providers.find(([sel]) => sel.some(s => s.language === 'javascript'));
    const text = 'function f(){if(a?.b??c){return 1}}';
    const doc = {
      uri: { path: '/w/src/a.js', scheme: 'vscode-vfs', toString: () => 'vscode-vfs:/w/src/a.js' }, fileName: '/w/src/a.js',
      languageId: 'javascript', isUntitled: false, eol: 1,
      getText: () => text, validateRange: r => r
    };
    const edits = await jsProvider.provideDocumentFormattingEdits(doc, { tabSize: 4, insertSpaces: true });
    assert.strictEqual(edits.length, 1, log.join('\n'));
    assert.strictEqual(edits[0].newText, 'function f() {\n  if (a?.b ?? c) {\n    return 1\n  }\n}\n');
  });
}
