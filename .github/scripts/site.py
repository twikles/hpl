"""Remplace les marques du site avant sa mise en ligne (dossier donné en argument)."""
import pathlib
import re
import sys

root = pathlib.Path(sys.argv[1])
for f in root.rglob("*.html"):
    s = f.read_text()
    soon = "à venir" if f.relative_to(root).parts[0] == "fr" else "coming soon"
    s = re.sub(r'<a[^>]*href="mailto:\{\{CONTACT_EMAIL\}\}"[^>]*>.*?</a>', soon, s, flags=re.S)
    s = s.replace("{{CONTACT_EMAIL}}", soon)
    s = s.replace("{{DOMAIN}}", "twikles.github.io/hpl")
    # Aperçu : pas d'indexation tant que le contact et le domaine manquent.
    s = s.replace("<head>", '<head>\n<meta name="robots" content="noindex, nofollow">', 1)
    f.write_text(s)
