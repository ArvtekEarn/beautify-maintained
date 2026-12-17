# VS Code e2e

`python3 e2e/web.py --vsix beautify-maintained.vsix` runs 10 checks (listed at the top of web.py) in a real VS Code: the
server web build (remote extension host, as in Remote-SSH / WSL / Codespaces) driven by Chromium through Playwright.
`--original` runs the same checks on the original HookyQR.beautify 1.5.0 .vsix and only reports.

Result, 17 Dec 2026, VS Code 1.151.0:

| Check | Beautify (Maintained) 1.6.0 | Original 1.5.0 |
|---|---|---|
| 1 `?.` `??` `&&=` | PASS | FAIL `a ? .b ? ? c`, `o.x && = 1` |
| 2 `.jsbeautifyrc` with a multi-line comment | PASS | FAIL (not parsed, file left as is) |
| 3 `files.insertFinalNewline` | PASS | FAIL |
| 4 Format Selection keeps indentation | PASS | PASS |
| 5 `beautify.ignore` | PASS | PASS |
| 6 JSX in `.jsx` | PASS | FAIL (not formatted) |
| 7 Tailwind `@apply hover:` | PASS | FAIL `hover: bg-red-500` |
| 8 broken `.jsbeautifyrc` notification | PASS | PASS |
| 9 untitled JSON | PASS | PASS |
| 10 default formatter migration | PASS | FAIL (no such command) |
| **Total** | **10/10** | **4/10** |
