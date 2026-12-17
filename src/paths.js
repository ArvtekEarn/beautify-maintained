'use strict';
// Forward-slash path helpers (URI paths), so the same code runs in Node and in the browser (no `path` polyfill).
function dirname(p) {
  const s = p.replace(/\/+$/, '');
  const i = s.lastIndexOf('/');
  if (i < 0) return '.';
  if (i === 0) return '/';
  if (/^\/?[A-Za-z]:$/.test(s.slice(0, i))) return s.slice(0, i + 1); // /c:/x → /c:/
  return s.slice(0, i);
}
function join(a, b) {
  return (a.endsWith('/') ? a : a + '/') + b.replace(/^\/+/, '');
}
function isAbsolute(p) {
  return /^\//.test(p) || /^[A-Za-z]:[\\/]/.test(p);
}
/** Normalise "a/b/../c" and "./" segments. */
function normalize(p) {
  const abs = p.startsWith('/');
  const out = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); }
    else out.push(seg);
  }
  return (abs ? '/' : '') + out.join('/');
}
function resolve(base, p) {
  p = p.replace(/\\/g, '/');
  if (/^[A-Za-z]:\//.test(p)) return '/' + p;
  return normalize(p.startsWith('/') ? p : join(base, p));
}
/** `file` relative to `dir`, or undefined when it is not inside it. */
function relativeInside(dir, file) {
  const base = dir.endsWith('/') ? dir : dir + '/';
  const a = file.toLowerCase(), b = base.toLowerCase(); // drive letters / case-insensitive FS: lenient
  return a.startsWith(b) ? file.slice(base.length) : undefined;
}
module.exports = { dirname, join, isAbsolute, normalize, resolve, relativeInside };
