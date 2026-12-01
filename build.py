#!/usr/bin/env python3
"""Assemble la page autonome index.html à partir des sources de src/.

Usage : python3 build.py
Aucune dépendance : Python 3 suffit.
"""
import os

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'src')


def read(name):
    with open(os.path.join(SRC, name), encoding='utf-8') as f:
        return f.read()


def script(name):
    return '<script>\n' + read(name) + '\n</script>'


head = read('head.html')          # titre, polices, feuille de style
body = read('body.html')          # structure de la page
parts = [
    read('wasm-kernel.html'),     # noyau de calcul WebAssembly SIMD (binaire encodé en base64)
    script('lbm.js'),             # solveur sur le processeur et géométrie des profils
    script('gpu.js'),             # solveur sur la carte graphique (WebGL2)
    script('app.js'),             # interface, mesures, rendu
]

page = (
    '<!doctype html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n'
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
    + head + '\n</head>\n<body>\n' + body + '\n' + '\n'.join(parts) + '\n</body>\n</html>\n'
)

out = os.path.join(ROOT, 'index.html')
with open(out, 'w', encoding='utf-8') as f:
    f.write(page)
print('index.html écrit (%d ko)' % (len(page.encode('utf-8')) // 1024))
