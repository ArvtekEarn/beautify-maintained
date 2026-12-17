'use strict';
// Minimal EditorConfig resolver that reads files through a callback, so it works on any file system VS Code
// gives (local, remote, virtual, web). The original called the `editorconfig` package's parseSync, which needs
// Node's fs and therefore could not work in VS Code for the web or in virtual workspaces.
// Checked against the reference `editorconfig` npm package in test/editorconfig.test.js.
const path = require('./paths');
const { expand } = require('brace-expansion');

const KNOWN = new Set(['indent_style', 'indent_size', 'tab_width', 'end_of_line', 'charset',
  'trim_trailing_whitespace', 'insert_final_newline', 'max_line_length', 'root']);

/** INI text → { root: boolean, sections: [[glob, {k: v}]] } */
function parse(text) {
  const out = { root: false, sections: [] };
  let cur = null;
  for (let line of String(text).split(/\r?\n/)) {
    line = line.trim();
    if (!line || line[0] === '#' || line[0] === ';') continue;
    const sec = /^\[(.*)\]$/.exec(line);
    if (sec) { cur = {}; out.sections.push([sec[1], cur]); continue; }
    const kv = /^([^=:]+?)\s*[=:]\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].trim().toLowerCase();
    let val = kv[2].trim();
    if (KNOWN.has(key)) val = val.toLowerCase();
    if (val === 'true') val = true; else if (val === 'false') val = false;
    else if (/^\d+$/.test(val)) val = parseInt(val, 10);
    if (cur) cur[key] = val;
    else if (key === 'root') out.root = val === true;
  }
  return out;
}

/** One brace-free EditorConfig glob → regex source. `**` matches across '/', even inside a segment (`lib/**.js`). */
function globToRegex(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '\\' && i + 1 < g.length) { re += g[++i].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); }
    else if (c === '*') {
      if (g[i + 1] === '*') {
        i++;
        if (g[i + 1] === '/' ) { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '[') {
      const end = g.indexOf(']', i + 1);
      const body = end > i ? g.slice(i + 1, end) : '';
      if (end < 0 || body.includes('/')) re += '\\[';
      else {
        re += '[' + (body[0] === '!' ? '^' + body.slice(1) : body).replace(/\\/g, '\\\\') + ']';
        i = end;
      }
    } else re += c.replace(/[.+^${}()|\]\\/]/g, '\\$&');
  }
  return re;
}

/** Does a section glob of the .editorconfig in `dir` match `file` (absolute, forward slashes)? */
function matches(glob, dir, file) {
  let g = glob;
  // a '/' outside [...] makes the glob relative to the .editorconfig's directory
  const hasSlash = /\//.test(g.replace(/\[[^\]]*\]/g, ''));
  if (g.startsWith('/')) g = g.slice(1);
  const base = dir.endsWith('/') ? dir : dir + '/';
  if (!file.startsWith(base)) return false;
  const rel = file.slice(base.length);
  const prefix = hasSlash ? '' : '(?:.*/)?';
  return expand(g).some(x => new RegExp('^' + prefix + globToRegex(x) + '$').test(rel));
}

/**
 * @param {string} file absolute path with forward slashes
 * @param {(p: string) => Promise<string|undefined>} read returns undefined when the file does not exist
 * @returns {Promise<object>} properties, closest file wins, later sections win
 */
async function resolve(file, read) {
  const chain = [];
  let dir = path.dirname(file);
  for (;;) {
    const text = await read(path.join(dir, '.editorconfig'));
    if (text !== undefined) {
      const p = parse(text);
      chain.unshift([dir, p]);
      if (p.root) break;
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  const props = {};
  for (const [d, p] of chain) {
    for (const [glob, kv] of p.sections) if (matches(glob, d, file)) Object.assign(props, kv);
  }
  // spec defaults
  if (props.indent_style === 'tab' && props.indent_size === undefined) props.indent_size = 'tab';
  if (typeof props.indent_size === 'number' && props.tab_width === undefined) props.tab_width = props.indent_size;
  if (props.indent_size === 'tab' && typeof props.tab_width === 'number') props.indent_size = props.tab_width;
  return props;
}

module.exports = { parse, matches, resolve, globToRegex };
