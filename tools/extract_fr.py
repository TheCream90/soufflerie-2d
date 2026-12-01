#!/usr/bin/env python3
"""Liste les chaînes françaises de l'interface (pour la table de traduction i18n/en.json)."""
import json, re, sys, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def rd(p): return open(os.path.join(ROOT, p), encoding='utf-8').read()
out = []
seen = set()
def add(s):
    s = s.strip()
    if len(s) < 2 or s in seen: return
    if not re.search(r'[A-Za-zÀ-ÿ]{2}', s): return
    seen.add(s); out.append(s)
# HTML : textes entre balises et attributs lisibles
for f in ['src/body.html', 'src/head.html']:
    t = rd(f)
    t = re.sub(r'<style>.*?</style>', '', t, flags=re.S)
    for m in re.finditer(r'>([^<>]+)<', t): add(m.group(1))
    for m in re.finditer(r'\b(?:title|aria-label|placeholder|content)="([^"]+)"', t): add(m.group(1))
# JS : littéraux de chaîne contenant du texte français
FR = re.compile(r"[àâçéèêëîïôûùüÿœ]|\b(?:le|la|les|des|du|de|un|une|et|ou|sur|avec|pour|pas|en|au|aux|est|sont|par|dans)\b", re.I)
CODE = re.compile(r"void main|uniform |#version|=>|rgba?\(|var\(--|^[.#\[]|^[a-z]+[A-Z]|\\n|px\b|^\s*$|^[\w-]+:[\w-]|^[a-z0-9_.-]+$")
def keep(s):
    if FR.search(s): return not CODE.search(s) or bool(re.search(r'[àâçéèêëîïôûùüÿœ]', s))
    if re.search(r'^[A-ZÀ-Ý][a-zà-ÿ]{2,}', s) and not CODE.search(s): return True
    return False
for f in sorted('src/app/' + x for x in os.listdir(os.path.join(ROOT, 'src/app'))) + ['src/lbm.js', 'src/gpu.js']:
    t = rd(f)
    t = re.sub(r'^\s*//.*$', '', t, flags=re.M)
    for m in re.finditer(r"'((?:[^'\\\n]|\\.)*)'|\"((?:[^\"\\\n]|\\.)*)\"|`((?:[^`\\]|\\.)*)`", t):
        s = m.group(1) or m.group(2) or m.group(3) or ''
        if keep(s):
            add(s)
for e in json.load(open(os.path.join(ROOT, 'data/airfoils/index.json'), encoding='utf-8')): add(e['sub'])
json.dump(out, sys.stdout, ensure_ascii=False, indent=0)
print('\n%d chaînes' % len(out), file=sys.stderr)
