"""End-to-end in a real VS Code (web server build + Chromium via Playwright).
The web build runs the extension host on the server (as Remote-SSH / WSL / Codespaces) and the UI in the browser.

Usage: python3 e2e/web.py --vsix beautify-maintained.vsix
         [--server /tmp/vsserver/vscode-server-linux-x64-web] [--port 8163] [--original] [--shot out.png]
--original runs the same checks against the original HookyQR.beautify .vsix and reports what fails, exit 0.
Without it, any FAIL exits 1. Every check saves the file and compares it with the expected text.

 1 Format Document on JS with ?. ?? &&= (upstream #401 #402 #410 #411 #415)
 2 a .jsbeautifyrc with a multi-line /* */ comment is read (indent_size 2)
 3 files.insertFinalNewline: true → Format Document adds the final newline (the original read a setting that does not exist)
 4 Format Selection changes the selected lines only, keeping their indentation
 5 beautify.ignore "dist/**" leaves dist/ alone; the same text elsewhere is formatted
 6 JSX in a .jsx file (upstream #405)
 7 Tailwind `@apply hover:...` keeps the variant (upstream #408)
 8 a broken .jsbeautifyrc shows a notification naming the file (parity: the original does too)
 9 an unsaved (untitled) JSON buffer is formatted
10 "Beautify: Replace the Original Beautify as Default Formatter" rewrites the workspace setting"""
import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser()
ap.add_argument("--vsix", required=True)
ap.add_argument("--server", default="/tmp/vsserver/vscode-server-linux-x64-web")
ap.add_argument("--port", type=int, default=8163)
ap.add_argument("--original", action="store_true")
ap.add_argument("--shot", default="")
ap.add_argument("--keep", action="store_true", help="keep the temp folder (logs) for debugging")
a = ap.parse_args()
EXT = "HookyQR.beautify" if a.original else "arvtekearn.beautify-maintained"

with socket.socket() as s:
    if s.connect_ex(("127.0.0.1", a.port)) == 0:
        sys.exit(f"port {a.port} is already in use: pick another with --port")

root = tempfile.mkdtemp(prefix="bm-e2e-")
ws = os.path.join(root, "proj")
for d in [".vscode", "src", "rc", "dist", "bad", "jsx", "css"]:
    os.makedirs(os.path.join(ws, d))
W = lambda name, text: open(os.path.join(ws, name), "w", encoding="utf-8", newline="").write(text)
R = lambda name: open(os.path.join(ws, name), encoding="utf-8", newline="").read()
W("rc/.jsbeautifyrc", '{\n  /* team style:\n     two spaces */\n  "indent_size": 2\n}\n')
W("bad/.jsbeautifyrc", '{"indent_size": }\n')
SRC = {
    "src/a.js": "const v=a?.b??c;\nfunction f(o){o.x&&=1;return o?.y??0}",
    "rc/r.js": "function f(){if(a){return 1}}",
    "src/sel.js": "function f() {\n    if(a){b()}\n    if(c){d()}\n}\n",
    "dist/d.js": "var   x=1",
    "src/d2.js": "var   x=1",
    "jsx/App.jsx": 'const App=()=>{return <div className="a"><p>hi</p></div>}',
    "css/t.css": ".btn{@apply hover:bg-red-500 md:p-4;}",
    "bad/b.js": "var   y=2",
    "src/n.js": "var   n=1",
}
for k, v in SRC.items():
    W(k, v)

lang_fmt = {f"[{l}]": {"editor.defaultFormatter": EXT} for l in
            ["javascript", "javascriptreact", "json", "jsonc", "css", "html"]}
settings = {"workbench.startupEditor": "none", "files.autoSave": "off", "editor.formatOnSave": False,
            "files.insertFinalNewline": True, "editor.tabSize": 4, "editor.insertSpaces": True,
            "editor.detectIndentation": False, "beautify.ignore": ["dist/**"],
            "workbench.editor.untitled.hint": "hidden", **lang_fmt}
json.dump(settings, open(os.path.join(ws, ".vscode", "settings.json"), "w"), indent=1)

code = os.path.join(a.server, "bin", "code-server")
common = ["--extensions-dir", os.path.join(root, "ext"), "--server-data-dir", os.path.join(root, "data")]
subprocess.run([code, *common, "--install-extension", os.path.abspath(a.vsix)], check=True, capture_output=True)
srv = subprocess.Popen([code, *common, "--host", "127.0.0.1", "--port", str(a.port), "--without-connection-token",
                        "--accept-server-license-terms"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
results = []


def check(name, ok, detail=""):
    results.append(("PASS " if ok else "FAIL ") + name + ("" if ok else f": {str(detail)[:300]!r}"))


try:
    for _ in range(60):
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", a.port)) == 0:
                break
        time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--no-sandbox", "--disable-dev-shm-usage"])
        pg = b.new_page(viewport={"width": 1500, "height": 950})
        pg.goto(f"http://127.0.0.1:{a.port}/?folder={ws}")
        pg.wait_for_selector(".monaco-workbench", timeout=90000)
        time.sleep(6)
        for _ in range(20):  # trust the folder, as a user who cloned it would
            yes = pg.get_by_role("button", name="Yes, I trust the authors")
            if yes.count():
                yes.first.click(); time.sleep(3)
            if pg.locator(".statusbar-item", has_text="Restricted Mode").count():
                break
            time.sleep(1)
        for _ in range(3):
            if not pg.locator(".statusbar-item", has_text="Restricted Mode").count():
                break
            pg.locator(".statusbar-item", has_text="Restricted Mode").first.click(); time.sleep(3)
            btn = pg.locator(".workspace-trust-editor .monaco-button", has_text="Trust").first
            if btn.count():
                btn.click(); time.sleep(4)
        check("0 workspace trusted", not pg.locator(".statusbar-item", has_text="Restricted Mode").count())
        while pg.locator(".monaco-modal-editor-block").count():
            pg.keyboard.press("Escape"); time.sleep(1)
        pg.keyboard.press("Control+k"); pg.keyboard.press("w"); time.sleep(2)

        def click_editor():
            try:
                pg.click(".editor-group-container.active .monaco-editor .view-lines", timeout=5000)
            except Exception:
                pg.keyboard.press("Control+1")
            time.sleep(0.3)

        def palette(cmd):
            pg.keyboard.press("F1"); time.sleep(0.8)
            pg.keyboard.type(cmd); time.sleep(1.2); pg.keyboard.press("Enter"); time.sleep(0.8)

        def open_file(rel):
            pg.keyboard.press("Control+p"); time.sleep(1)
            pg.keyboard.type(rel); time.sleep(1.5); pg.keyboard.press("Enter"); time.sleep(2)
            click_editor()

        def format_and_save(rel, select_lines=None):
            open_file(rel)
            if select_lines:
                first, last = select_lines
                pg.keyboard.press("Control+g"); time.sleep(0.4); pg.keyboard.type(str(first)); pg.keyboard.press("Enter")
                time.sleep(0.4); pg.keyboard.press("Home"); pg.keyboard.press("Home")
                for _ in range(last - first):
                    pg.keyboard.press("Shift+Down")
                pg.keyboard.press("Shift+End"); time.sleep(0.3)
                palette("Format Selection")
            else:
                palette("Format Document")
            time.sleep(3)
            pg.keyboard.press("Escape")
            pg.keyboard.press("Control+s"); time.sleep(1.5)
            return R(rel)

        def notifications():
            palette("Notifications: Show Notifications"); time.sleep(1.5)
            t = " | ".join(pg.locator(".notifications-center .monaco-list-row, .notification-toast").all_inner_texts())
            pg.keyboard.press("Escape")
            return t

        for _ in range(2):
            palette("Notifications: Clear All Notifications")
        got = format_and_save("src/a.js")
        want = "const v = a?.b ?? c;\n\nfunction f(o) {\n    o.x &&= 1;\n    return o?.y ?? 0\n}\n"
        check("1 Format Document: ?. ?? &&= intact (#401 #410 #411)", got == want, got)
        got = format_and_save("rc/r.js")
        check("2 .jsbeautifyrc with a multi-line comment read (indent 2)", got == "function f() {\n  if (a) {\n    return 1\n  }\n}\n", got)
        # 3: look at the buffer right after Format Document (saving would add the newline whatever the formatter did)
        open_file("src/n.js")
        palette("Format Document"); time.sleep(3)
        n_lines = pg.locator(".editor-group-container.active .view-lines .view-line").count()
        palette("View: Revert and Close Editor"); time.sleep(1)
        check("3 files.insertFinalNewline: the formatter adds the final newline", n_lines == 2, n_lines)
        got = format_and_save("src/sel.js", select_lines=(2, 2))
        check("4 Format Selection: line 2 only, indentation kept",
              got == "function f() {\n    if (a) {\n        b()\n    }\n    if(c){d()}\n}\n", got)
        got = format_and_save("dist/d.js")
        got2 = format_and_save("src/d2.js")
        check("5 beautify.ignore dist/** left alone (VS Code adds the final newline on save), same text elsewhere formatted",
              got.rstrip("\n") == SRC["dist/d.js"] and got2 == "var x = 1\n", (got, got2))
        got = format_and_save("jsx/App.jsx")
        check("6 JSX in .jsx (#405)", got == 'const App = () => {\n    return <div className="a"><p>hi</p></div>\n}\n', got)
        got = format_and_save("css/t.css")
        check("7 Tailwind @apply hover: kept (#408)", "@apply hover:bg-red-500 md:p-4;" in got and got.startswith(".btn {\n"), got)
        for _ in range(2):
            palette("Notifications: Clear All Notifications")
        format_and_save("bad/b.js")
        n = notifications()
        check("8 broken .jsbeautifyrc → notification naming the file", "bad/.jsbeautifyrc" in n, n)
        for _ in range(3):
            palette("Notifications: Clear All Notifications")
        # 9 untitled JSON
        pg.keyboard.press("Control+n"); time.sleep(1.5)
        palette("Change Language Mode"); time.sleep(0.5)
        pg.keyboard.type("JSON"); time.sleep(1.2); pg.keyboard.press("Enter"); time.sleep(2)
        click_editor()
        pg.keyboard.type('{"a":1,"b":[1,2]}'); time.sleep(0.5)
        palette("Format Document"); time.sleep(3)
        txt = pg.locator(".editor-group-container.active .view-lines").inner_text().replace(" ", " ")
        if pg.locator(".quick-input-widget:visible").count():
            pg.keyboard.press("Escape")
        lines = [l.rstrip() for l in txt.splitlines() if l.strip()]
        check("9 untitled JSON buffer formatted", lines == ['{', '"a": 1,', '"b": [1, 2]', '}'] or
              lines == ['{', '    "a": 1,', '    "b": [1, 2]', '}'], lines)
        if a.shot:
            pg.screenshot(path=a.shot)
        pg.keyboard.press("Control+a"); pg.keyboard.press("Delete")
        palette("View: Revert and Close Editor"); time.sleep(1)
        # 10 migrate the default formatter from the original
        s = json.load(open(os.path.join(ws, ".vscode", "settings.json")))
        s["[less]"] = {"editor.defaultFormatter": "HookyQR.beautify"}
        json.dump(s, open(os.path.join(ws, ".vscode", "settings.json"), "w"), indent=1)
        time.sleep(3)
        palette("Beautify: Replace the Original Beautify as Default Formatter"); time.sleep(3)
        less = json.load(open(os.path.join(ws, ".vscode", "settings.json"))).get("[less]", {})
        check("10 default formatter migrated from HookyQR.beautify",
              less.get("editor.defaultFormatter") == "arvtekearn.beautify-maintained", less)
        b.close()
finally:
    srv.terminate()
    try:
        srv.wait(10)
    except subprocess.TimeoutExpired:
        srv.kill()
    for pid in os.listdir("/proc"):
        try:
            cmd = open(f"/proc/{pid}/cmdline", "rb").read() if pid.isdigit() else b""
            if root.encode() in cmd:
                os.kill(int(pid), 15)
        except (OSError, ProcessLookupError):
            pass

print(f"vsix {os.path.basename(a.vsix)}{' (original)' if a.original else ''}")
print("\n".join(results))
if a.keep:
    print("kept", root)
else:
    shutil.rmtree(root, ignore_errors=True)
failed = any(r.startswith("FAIL") for r in results)
sys.exit(1 if failed and not a.original else 0)
