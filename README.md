# Beautify (Maintained)

Beautify **JavaScript, JSON, CSS, SCSS, Less and HTML** in VS Code with [js-beautify](https://github.com/beautify-web/js-beautify) 2,
honouring your `.jsbeautifyrc` and `.editorconfig`.

A maintained fork of [Beautify by HookyQR](https://github.com/HookyQR/VSCodeBeautify) (10.7 million installs). Its last
release was 1.5.0 in May 2019, it ships js-beautify 1.10.0, and VS Code now marks it **deprecated: no longer maintained**.
This fork keeps the same settings (`beautify.*`), the same `.jsbeautifyrc` files and the same behaviour, on a current engine.

## What is fixed

| Upstream issue | Original 1.5.0 | Beautify (Maintained) |
|---|---|---|
| [#401](https://github.com/HookyQR/VSCodeBeautify/issues/401) [#402](https://github.com/HookyQR/VSCodeBeautify/issues/402) [#411](https://github.com/HookyQR/VSCodeBeautify/issues/411) [#415](https://github.com/HookyQR/VSCodeBeautify/issues/415) optional chaining | `a?.b ?? c` → `a ? .b ? ? c` (breaks the code) | `a?.b ?? c` |
| [#410](https://github.com/HookyQR/VSCodeBeautify/issues/410) logical assignment | `a &&= b` → `a && = b` | `a &&= b` |
| class `#private` fields, `1_000_000` | `# p = 1`, `1 _000_000` | kept |
| [#395](https://github.com/HookyQR/VSCodeBeautify/issues/395) tagged templates | ``String.raw `x` `` | ``String.raw`x` `` |
| [#408](https://github.com/HookyQR/VSCodeBeautify/issues/408) Tailwind `@apply hover:…` | `hover: bg-red-500` | `hover:bg-red-500` |
| [#331](https://github.com/HookyQR/VSCodeBeautify/issues/331) `[data-x~="a"]` with `space_around_combinator` | `[data-x ~ ="a"]` (invalid CSS; still so in js-beautify 2.0.3) | kept |
| [#405](https://github.com/HookyQR/VSCodeBeautify/issues/405) JSX | `< p > hi < /p>` | JSX kept (`e4x` on for `.jsx` / JavaScript React) |
| `files.insertFinalNewline` | ignored (read a setting name that does not exist) | honoured |
| `.jsbeautifyrc` with a multi-line `/* */` comment or a trailing comma | "didn't parse correctly" | real JSONC parser |
| [#377](https://github.com/HookyQR/VSCodeBeautify/issues/377) a `.jsbeautifyrc` that sets one option | resets tab size and everything else to js-beautify defaults | merged over your editor and `.editorconfig` settings |
| `beautify.ignore` on Windows | never matched (`src\x.js`) | forward-slash paths |
| broken `.jsbeautifyrc` | "didn't parse correctly" | the error and its position, + a log of which config each file used (**Beautify: Show Log**) |
| [#390](https://github.com/HookyQR/VSCodeBeautify/issues/390) [#400](https://github.com/HookyQR/VSCodeBeautify/issues/400) virtual workspaces, VS Code for the web | not supported | supported (no Node `fs`, a browser build) |
| [#389](https://github.com/HookyQR/VSCodeBeautify/issues/389) Workspace Trust | not declared | works in Restricted Mode (formatting runs no code) |
| [#386](https://github.com/HookyQR/VSCodeBeautify/issues/386) slow start | activates on `*` (every window, at startup) | activates on its languages / after startup |
| CRLF files | `files.eol` (`"auto"` is not an end of line) | the document's own line ending |
| `html.format.contentUnformatted`, `templating` | ignored | passed on |
| Django / Jinja / Handlebars files | not formatted by default | `django-html`, `jinja-html`, `handlebars` mapped to the HTML beautifier |

Also: the selected lines keep their indentation and get no extra final newline; `/* beautify ignore:start */ … /* beautify ignore:end */`
and `<!-- beautify ignore:start --> … <!-- beautify ignore:end -->` keep regions as they are ([#374](https://github.com/HookyQR/VSCodeBeautify/issues/374)).

**Same output otherwise:** on 4,490 JavaScript files without modern syntax (from `node_modules`, default options), 98.7 %
format byte-identical to the original 1.5.0; the rest differ by js-beautify fixes made since 2019.

## Moving from the original

1. Install **Beautify (Maintained)**, then disable or uninstall the original **Beautify** (HookyQR).
2. Your `beautify.*` settings and `.jsbeautifyrc` files keep working as they are.
3. If your settings say `"editor.defaultFormatter": "HookyQR.beautify"`, run **Beautify: Replace the Original Beautify as
   Default Formatter** (you are offered this once on first start). Or **Beautify: Use as Default Formatter** for the current language.
4. Keybindings on `HookyQR.beautify` / `HookyQR.beautifyFile` keep working once the original is uninstalled.

## Use

- **Format Document** / **Format Selection** / format on save (`"editor.formatOnSave": true`), with Beautify (Maintained) as the
  default formatter for the language.
- **Beautify: Beautify File** and **Beautify: Beautify Selection** from the Command Palette, on any file; if the type is unclear
  you are asked JS, CSS or HTML.

## Where the options come from

Same order as the original, then merged over the VS Code / `.editorconfig` options instead of replacing them:

1. `.jsbeautifyrc` in the file's folder, then each parent up to the workspace folder;
2. the `beautify.config` setting: an object of js-beautify options, or a path (absolute or relative to the workspace folder);
3. `.jsbeautifyrc` above the workspace folder;
4. `~/.jsbeautifyrc`.

Under those: `.editorconfig` (indent style/size, end of line, final newline, max line length), and below that your VS Code settings:
`editor.tabSize`, `editor.insertSpaces`, `files.insertFinalNewline`, the `html.format.*` settings for HTML, and
`javascript.format.insertSpaceAfterFunctionKeywordForAnonymousFunctions` / `…InsertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis`.

A `.jsbeautifyrc` can have `js`, `css` and `html` sections for options that differ per beautifier:

```jsonc
{
  "indent_size": 4,
  "css": { "indent_size": 2 },   // comments and trailing commas are fine
}
```

All js-beautify options: [Settings.md](Settings.md) and the [js-beautify README](https://github.com/beautify-web/js-beautify#options).

## Settings

| Setting | Default | |
|---|---|---|
| `beautify.language` | JS: javascript, javascriptreact, json, jsonc, `.jshintrc`, `.jsbeautifyrc` · CSS: css, less, scss · HTML: htm, html, django-html, jinja-html, handlebars | Which files each beautifier formats: an array of language ids, or `{ "type": [...], "ext": [...], "filename": [...] }`; `null` turns one off |
| `beautify.ignore` | `[]` | Globs (relative to the workspace folder) that Format Document / format on save skip |
| `beautify.config` | `null` | A path to a config file or an object of options |

## Credits

Original extension © 2016 HookyQR and contributors (MIT). js-beautify © Einar Lielmanis, Liam Newman and contributors (MIT).
This fork is published by ArvtekEarn and is not affiliated with HookyQR or the js-beautify project.
