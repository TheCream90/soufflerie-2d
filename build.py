#!/usr/bin/env python3
"""Assemble la page autonome à partir des sources de src/.

Usage : python3 build.py
  index.html          version française (GitHub Pages, racine)
  en/index.html       version anglaise, traduite à partir de i18n/en.json
  dist/soufflerie.fragment.html   même page sans <html>/<head>/<body> (artefact Claude)
Aucune dépendance : Python 3 suffit.
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'src')
SHARE_BASE = 'https://thecream90.github.io/soufflerie-2d/'


def read(path):
    with open(os.path.join(ROOT, path), encoding='utf-8') as f:
        return f.read()


# ---------------------------------------------------------------- modules
# app.js est découpé en modules (src/app/*.js) concaténés dans une seule fonction : ils partagent la même portée.
def app_js():
    d = os.path.join(SRC, 'app')
    if not os.path.isdir(d):
        return read('src/app.js')
    files = sorted(f for f in os.listdir(d) if f.endswith('.js'))
    body = '\n'.join(read(os.path.join('src', 'app', f)) for f in files)
    return ("/* Soufflerie 2D : interface, rendu, mesures (assemblé à partir de src/app/*.js). */\n"
            "(function () {\n  'use strict';\n" + body + "\n})();\n")


def airfoil_lib():
    # bibliothèque de profils réels : coordonnées UIUC reprises telles quelles (data/airfoils)
    d = os.path.join(ROOT, 'data', 'airfoils')
    idx = json.loads(read('data/airfoils/index.json'))
    out = []
    for e in idx:
        with open(os.path.join(d, e['k'] + '.dat'), encoding='utf-8', errors='replace') as f:
            rows = []
            for line in f.read().splitlines()[1:]:
                m = line.replace(',', ' ').split()
                if len(m) >= 2:
                    try:
                        rows.append('%g %g' % (float(m[0]), float(m[1])))
                    except ValueError:
                        pass
        out.append({'k': e['k'], 'name': e['name'], 'sub': e['sub'], 'dat': '\n'.join(rows)})
    return 'const AIRFOIL_LIB = ' + json.dumps(out, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c') + ';'


def sources():
    return {
        'head': read('src/head.html'),             # titre, polices, feuille de style
        'body': read('src/body.html'),             # structure de la page
        'kernel': read('src/wasm-kernel.html'),    # noyau WebAssembly SIMD (binaire en base64, voir kernel/)
        'lbm': read('src/lbm.js'),                 # solveur sur le processeur et géométrie des profils
        'gpu': read('src/gpu.js'),                 # solveur sur la carte graphique (WebGL2)
        'lib': airfoil_lib(),                      # profils réels
        'app': app_js(),                           # interface, mesures, rendu
    }


# ---------------------------------------------------------------- traduction
JS_LIT = re.compile(r"'((?:[^'\\\n]|\\.)*)'|\"((?:[^\"\\\n]|\\.)*)\"")


def unesc(s, q):
    return s.replace('\\' + q, q).replace('\\\\', '\\')


def esc(s, q):
    return s.replace('\\', '\\\\').replace(q, '\\' + q)


class Translator:
    def __init__(self, table):
        self.t = table
        self.used = set()

    def word(self, raw):
        core = raw.strip()
        if core in self.t:
            self.used.add(core)
            lead = raw[:len(raw) - len(raw.lstrip())]
            trail = raw[len(raw.rstrip()):]
            v = self.t[core]
            if v[:1] in ';:,.)' and v[:2] != '..':
                lead = ''          # typographie anglaise : pas d'espace avant la ponctuation
            return lead + v + trail
        return None

    def js(self, code):
        def sub(m):
            q = "'" if m.group(1) is not None else '"'
            raw = m.group(1) if m.group(1) is not None else m.group(2)
            r = self.word(unesc(raw, q))
            return m.group(0) if r is None else q + esc(r, q) + q
        # les commentaires de ligne ne sont pas traduits (évite d'apparier des apostrophes de commentaire)
        out = []
        for line in code.split('\n'):
            i = line.find('//')
            if i >= 0 and not re.search(r"['\"`][^'\"`]*//", line[:i + 2]) and line[:i].count("'") % 2 == 0 and line[:i].count('"') % 2 == 0:
                out.append(JS_LIT.sub(sub, line[:i]) + line[i:])
            else:
                out.append(JS_LIT.sub(sub, line))
        return '\n'.join(out)

    def html(self, h):
        def text(m):
            r = self.word(m.group(1))
            return m.group(0) if r is None else '>' + r + '<'
        def attr(m):
            r = self.word(m.group(2))
            return m.group(0) if r is None else m.group(1) + '="' + r.replace('"', '&quot;') + '"'
        h = re.sub(r'>([^<>]+)<', text, h)
        return re.sub(r'\b(title|aria-label|placeholder)="([^"]+)"', attr, h)


def translate(src, lang):
    if lang == 'fr':
        return src
    tr = Translator(json.loads(read('i18n/%s.json' % lang)))
    out = dict(src)
    out['head'] = tr.html(src['head'])
    out['body'] = tr.html(src['body'])
    for k in ('lbm', 'gpu', 'app'):
        out[k] = tr.js(src[k])
    lib = json.loads(src['lib'][len('const AIRFOIL_LIB = '):-1].replace('\\u003c', '<'))
    for e in lib:
        e['sub'] = tr.t.get(e['sub'], e['sub'])
    out['lib'] = 'const AIRFOIL_LIB = ' + json.dumps(lib, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c') + ';'
    out['app'] = out['app'].replace("'fr-FR'", "'en-US'").replace("document.documentElement.lang = 'fr'", "document.documentElement.lang = 'en'")
    unused = sorted(set(tr.t) - tr.used)
    if unused:
        print('  %d entrées de i18n/%s.json non utilisées' % (len(unused), lang), file=sys.stderr)
        if '-v' in sys.argv:
            for u in unused:
                print('    ' + u[:90], file=sys.stderr)
    return out


def assemble(s, lang, other):
    body = s['body'].replace('data-lang-href=""', 'data-lang-href="%s"' % other)
    scripts = [s['kernel'], '<script>\n' + s['lbm'] + '\n</script>', '<script>\n' + s['gpu'] + '\n</script>',
               '<script>\n' + s['lib'] + '\n</script>', '<script>\n' + s['app'] + '\n</script>']
    frag = s['head'] + '\n' + body + '\n' + '\n'.join(scripts) + '\n'
    page = ('<!doctype html>\n<html lang="%s">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' % lang
            + s['head'] + '\n</head>\n<body>\n' + body + '\n' + '\n'.join(scripts) + '\n</body>\n</html>\n')
    return page, frag


def write(rel, text):
    p = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(text)
    print('%s écrit (%d ko)' % (rel, len(text.encode('utf-8')) // 1024))


src = sources()
fr_page, fr_frag = assemble(translate(src, 'fr'), 'fr', 'en/')
write('index.html', fr_page)
write('dist/soufflerie.fragment.html', fr_frag)
en_page, en_frag = assemble(translate(src, 'en'), 'en', '../')
write('en/index.html', en_page)
write('dist/soufflerie-en.fragment.html', en_frag)
