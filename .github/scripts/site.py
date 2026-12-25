"""Remplace les marques du site avant sa mise en ligne (dossier donné en argument)."""
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
for f in root.rglob("*.html"):
    s = f.read_text()
    s = s.replace("{{DOMAIN}}", "twikles.github.io/hpl")
    # Aperçu : pas d'indexation tant que le domaine manque.
    s = s.replace("<head>", '<head>\n<meta name="robots" content="noindex, nofollow">', 1)
    f.write_text(s)
