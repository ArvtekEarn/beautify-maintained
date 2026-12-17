'use strict';
// Where the js-beautify options for a document come from. Same lookup order as the original 1.5.0:
//   1. .jsbeautifyrc in the file's folder, then each parent up to the workspace folder
//   2. the `beautify.config` setting (an object, or a path absolute or relative to the workspace folder)
//   3. .jsbeautifyrc above the workspace folder
//   4. ~/.jsbeautifyrc
// Changed: the options found are merged over the VS Code / .editorconfig ones instead of replacing them, so a
// .jsbeautifyrc that only sets `brace_style` no longer resets the indent to 4 spaces (upstream #377); and every
// file is read through `read`, so this works on remote, virtual and web file systems.
const path = require('./paths');
const core = require('./core');
const editorconfig = require('./editorconfig');

async function findUp(dir, name, stopAt, read) {
  for (;;) {
    const p = path.join(dir, name);
    const text = await read(p);
    if (text !== undefined) return { path: p, text };
    const up = path.dirname(dir);
    if (dir === stopAt || up === dir) return;
    dir = up;
  }
}

class ConfigError extends Error {
  constructor(file, message) {
    super(`${file}: ${message}`);
    this.file = file;
  }
}

/**
 * @param {object} a
 * @param {string} [a.file] document path (forward slashes); undefined for an untitled buffer
 * @param {string} [a.root] workspace folder path
 * @param {string} a.type js | css | html
 * @param {object} a.base options from VS Code settings (core.optionsFromVSCode)
 * @param {object|string|null} [a.setting] the beautify.config setting
 * @param {string} [a.home] home directory, when there is one (not in the browser)
 * @param {(p: string) => Promise<string|undefined>} a.read
 * @returns {Promise<{options: object, source: string}>}
 */
async function resolveOptions(a) {
  const opts = Object.assign({}, a.base);
  let source = 'VS Code settings';
  if (a.file) {
    try {
      const ec = await editorconfig.resolve(a.file, a.read);
      if (Object.keys(ec).length) { core.applyEditorconfig(ec, opts); source = '.editorconfig'; }
    } catch (e) { /* unreadable .editorconfig: same as none, like js-beautify */ }
  }
  const dir = a.file ? path.dirname(a.file) : a.root;
  let rc = dir ? await findUp(dir, '.jsbeautifyrc', a.root, a.read) : undefined;
  if (!rc) {
    const s = a.setting;
    if (s && typeof s === 'object') {
      return { options: Object.assign(opts, core.mergeOpts(s, a.type)), source: 'beautify.config setting' };
    }
    if (typeof s === 'string' && s.trim()) {
      const p = path.isAbsolute(s) ? path.resolve('/', s) : a.root ? path.resolve(a.root, s) : undefined;
      if (p) {
        const text = await a.read(p);
        if (text !== undefined) rc = { path: p, text };
      }
    }
  }
  if (!rc && a.root) {
    const up = path.dirname(a.root);
    if (up !== a.root) rc = await findUp(up, '.jsbeautifyrc', undefined, a.read);
  }
  if (!rc && a.home) {
    const p = path.join(a.home, '.jsbeautifyrc');
    const text = await a.read(p);
    if (text !== undefined) rc = { path: p, text };
  }
  if (!rc || !rc.text.trim()) return { options: opts, source };
  let parsed;
  try {
    parsed = core.parseRc(rc.text);
  } catch (e) {
    throw new ConfigError(rc.path, e.message);
  }
  return { options: Object.assign(opts, core.mergeOpts(parsed, a.type)), source: rc.path };
}

module.exports = { resolveOptions, findUp, ConfigError };
