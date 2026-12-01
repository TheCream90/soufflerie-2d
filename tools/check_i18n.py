#!/usr/bin/env python3
"""Cherche les chaînes restées en français dans la version anglaise (en/index.html)."""
import re, sys, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
t = open(os.path.join(ROOT, 'en', 'index.html'), encoding='utf-8').read()
t = re.sub(r'<style>.*?</style>', '', t, flags=re.S)
t = re.sub(r'const WASM_B64 = "[^"]*"', '', t)
t = re.sub(r'const AIRFOIL_LIB = .*?;\n', '', t)
t = re.sub(r'^\s*//.*$', '', t, flags=re.M)
t = re.sub(r'/\*.*?\*/', '', t, flags=re.S)
FR = re.compile(r"[àâçéèêëîïôûùœ]|\b(le|la|les|des|du|une|et|ou|sur|avec|pour|dans|aux|est|sont|par|corde|aile|profil|veine|portance|traînée|mesure|réglage|calcul|grille|mailles|écoulement)\b", re.I)
seen = set()
for m in re.finditer(r"'((?:[^'\\\n]|\\.)*)'|\"((?:[^\"\\\n]|\\.)*)\"|>([^<>{}]+)<", t):
    s = (m.group(1) or m.group(2) or m.group(3) or '').strip()
    if len(s) > 1 and FR.search(s) and s not in seen and not re.search(r'void main|uniform|#version|gl_|texelFetch', s):
        seen.add(s); print(repr(s))
print(len(seen), 'restantes', file=sys.stderr)
