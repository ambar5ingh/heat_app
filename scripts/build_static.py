"""
Build a static copy of the dashboard for GitHub Pages.

GitHub Pages only serves files, so this renders templates/index.html once and
copies static/ next to it. static/js/static-api.js then answers the
dashboard's /api/* calls in the browser (see that file for details).

Usage:  python scripts/build_static.py [output_dir]   (default: _site)
"""
import ast, shutil, sys
from pathlib import Path

from jinja2 import Environment, FileSystemLoader

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "_site").resolve()


def read_constant(name):
    """Read a literal constant from app.py without importing it (importing
    starts background threads and network calls)."""
    tree = ast.parse((ROOT / "app.py").read_text())
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", None) == name for t in node.targets):
            return ast.literal_eval(node.value)
    raise SystemExit(f"{name} not found in app.py")


def url_for(endpoint, filename=""):
    if endpoint != "static":
        raise ValueError(f"url_for({endpoint!r}) is not supported in the static build")
    return f"static/{filename}"


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(ROOT / "static", OUT / "static",
                    ignore=shutil.ignore_patterns("uploads"))
    env = Environment(loader=FileSystemLoader(ROOT / "templates"), autoescape=True)
    html = env.get_template("index.html").render(
        url_for=url_for,
        devices=read_constant("DEVICES"),
        refresh_seconds=read_constant("FETCH_INTERVAL"),
        static_build=True,
    )
    (OUT / "index.html").write_text(html, encoding="utf-8")
    (OUT / ".nojekyll").write_text("")
    print(f"Static site written to {OUT}")


if __name__ == "__main__":
    main()
