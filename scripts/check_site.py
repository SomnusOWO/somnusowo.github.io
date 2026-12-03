#!/usr/bin/env python3
"""Static integrity and hygiene checks for somnusowo.github.io."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

VOID_ELEMENTS = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)

STALE_SLUGS = (
    "vulpes-racing",
    "blog-post-1",
    "blog-post-2",
    "blog-post-3",
    "blog-post-4",
    "future-post",
)

SECRET_PATTERNS = (
    re.compile(r"BEGIN [A-Z0-9 ]*PRIVATE KEY"),
    re.compile(r"ghp_[A-Za-z0-9]{20,}"),
    re.compile(r"AKIA[0-9A-Z]{16}"),
)

IGNORED_STATIC_TOP_DIRS = frozenset(
    {
        ".git",
        ".github",
        ".devcontainer",
        "_data",
        "_drafts",
        "_includes",
        "_layouts",
        "_pages",
        "_portfolio",
        "_posts",
        "_publications",
        "_sass",
        "_site",
        "_teaching",
        "node_modules",
        "scripts",
        "vendor",
    }
)


class BalanceParser(HTMLParser):
    """Verify matching opening and closing HTML tags."""

    def __init__(self, filename: Path) -> None:
        super().__init__(convert_charrefs=True)
        self.filename = filename
        self.stack: list[tuple[str, int]] = []
        self.errors: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in VOID_ELEMENTS:
            return
        self.stack.append((t, self.getpos()[0]))

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        return

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in VOID_ELEMENTS:
            return
        if not self.stack:
            self.errors.append(
                f"{self.filename}: unexpected closing </{t}> at line {self.getpos()[0]}"
            )
            return
        open_tag, open_line = self.stack.pop()
        if open_tag != t:
            self.errors.append(
                f"{self.filename}: mismatched </{t}> at line {self.getpos()[0]} "
                f"(expected </{open_tag}> opened near line {open_line})"
            )


def fail(msg: str) -> None:
    print(f"[fail] {msg}", file=sys.stderr)
    sys.exit(1)


def read_site_theme() -> str:
    cfg = (ROOT / "_config.yml").read_text(encoding="utf-8")
    m = re.search(r'^site_theme\s*:\s*"?([^\s"#]+)', cfg, re.MULTILINE)
    return m.group(1) if m else "default"


def emit_scss(out_path: Path) -> None:
    theme = read_site_theme()
    raw = (ROOT / "assets/css/main.scss").read_text(encoding="utf-8")
    stripped = re.sub(r"\A---\r?\n---\r?\n?", "", raw)
    stripped = stripped.replace(
        "{{ site.site_theme | default: 'default' | append: '_light' }}",
        f"{theme}_light",
    )
    stripped = stripped.replace(
        "{{ site.site_theme | default: 'default' | append: '_dark' }}",
        f"{theme}_dark",
    )
    if theme == "stem":
        stripped = re.sub(
            r'\{%\s*if site\.site_theme == "stem"\s*%\}(.*?)\{%\s*endif\s*%\}',
            r"\1",
            stripped,
            flags=re.DOTALL,
        )
    else:
        stripped = re.sub(
            r'\{%\s*if site\.site_theme == "stem"\s*%\}.*?\{%\s*endif\s*%\}',
            "",
            stripped,
            flags=re.DOTALL,
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(stripped, encoding="utf-8")


def load_yaml_metadata() -> dict:
    ruby_script = r"""
require 'yaml'
require 'json'

root = ARGV[0]
Dir.chdir(root) do
  YAML.load_file('_config.yml')
  data_files = Dir.glob('_data/*.yml').sort
  data_files.each { |f| YAML.load_file(f) }
  nav = YAML.load_file('_data/navigation.yml')
  nav_urls = (nav['main'] || []).map { |item| item['url'] }.compact

  parse_collection = lambda do |pattern|
    Dir.glob(pattern).sort.map do |f|
      raw = File.read(f, encoding: 'UTF-8')
      unless raw =~ /\A---\r?\n(.*?)\r?\n---/m
        abort "Missing YAML front matter in #{f}"
      end
      fm = YAML.load($1)
      unless fm.is_a?(Hash)
        abort "Front matter in #{f} is not a mapping"
      end
      {
        'file' => f,
        'permalink' => fm['permalink'],
        'redirect_from' => fm['redirect_from']
      }
    end
  end

  result = {
    'data_count' => data_files.size,
    'nav_urls' => nav_urls,
    'pages' => parse_collection.call('_pages/*.{md,html}'),
    'portfolio' => parse_collection.call('_portfolio/*.md'),
    'posts' => parse_collection.call('_posts/*.md')
  }
  puts JSON.generate(result)
end
"""
    proc = subprocess.run(
        ["ruby", "-e", ruby_script, str(ROOT)],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout).strip()
        fail(f"YAML / front-matter check failed: {err}")
    return json.loads(proc.stdout)


def normalize_route(route: str) -> str:
    clean = route.split("#", 1)[0].split("?", 1)[0].strip()
    if not clean.startswith("/"):
        clean = "/" + clean
    last = clean.rsplit("/", 1)[-1]
    if clean != "/" and "." not in last and not clean.endswith("/"):
        clean += "/"
    return clean


def build_known_routes(meta: dict) -> set[str]:
    routes: set[str] = set()
    for p in meta["pages"]:
        if p.get("permalink"):
            routes.add(normalize_route(str(p["permalink"])))
        redirects = p.get("redirect_from") or []
        if isinstance(redirects, str):
            redirects = [redirects]
        for r in redirects:
            routes.add(normalize_route(str(r)))
    for item in meta["portfolio"]:
        if item.get("permalink"):
            routes.add(normalize_route(str(item["permalink"])))
        else:
            stem = Path(item["file"]).stem
            routes.add(f"/portfolio/{stem}/")
    for post in meta["posts"]:
        if post.get("permalink"):
            routes.add(normalize_route(str(post["permalink"])))
    for idx in ROOT.rglob("index.html"):
        rel = idx.relative_to(ROOT)
        if any(part in IGNORED_STATIC_TOP_DIRS for part in rel.parts):
            continue
        parent = rel.parent.as_posix()
        routes.add("/" if parent == "." else f"/{parent}/")
    return routes


def resolves_root_path(path: str, routes: set[str]) -> bool:
    clean = path.split("#", 1)[0].split("?", 1)[0].strip()
    if not clean:
        return True
    norm = normalize_route(clean)
    if norm in routes or clean in routes:
        return True
    rel = clean.lstrip("/")
    if not rel:
        return True
    candidate = ROOT / rel
    if candidate.is_file():
        return True
    if candidate.is_dir() and (candidate / "index.html").is_file():
        return True
    return False


def strip_markdown_code(text: str) -> str:
    text = re.sub(r"\A---\r?\n.*?\r?\n---\r?\n?", "", text, flags=re.DOTALL)
    text = re.sub(r"```.*?```", "", text, flags=re.DOTALL)
    text = re.sub(r"~~~.*?~~~", "", text, flags=re.DOTALL)
    text = re.sub(r"\$\$.*?\$\$", "", text, flags=re.DOTALL)
    text = re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL)
    text = re.sub(r"`[^`\n]+`", "", text)
    return text


def check_links_and_assets(meta: dict, routes: set[str]) -> None:
    for asset in ("images/profile.png", "images/favicon.svg"):
        p = ROOT / asset
        if not p.is_file() or p.stat().st_size == 0:
            fail(f"Required asset missing or empty: {asset}")

    for nav_url in meta["nav_urls"]:
        if isinstance(nav_url, str) and nav_url.startswith("/"):
            if not resolves_root_path(nav_url, routes):
                fail(f"_data/navigation.yml internal URL does not resolve: {nav_url}")

    for html_rel in ("lab/index.html", "lab/orderflow/index.html"):
        html_path = ROOT / html_rel
        if html_path.is_file():
            html_text = html_path.read_text(encoding="utf-8")
            for attr, target in re.findall(r'\b(href|src)="([^"]+)"', html_text):
                if target.startswith(("http://", "https://", "mailto:", "tel:", "data:", "#")):
                    continue
                if target.startswith("/"):
                    if not resolves_root_path(target, routes):
                        fail(f"{html_rel} {attr}={target!r} does not resolve to known route/file")
                else:
                    rel_target = (html_path.parent / target.split("#", 1)[0].split("?", 1)[0]).resolve()
                    if not rel_target.exists():
                        fail(f"{html_rel} {attr}={target!r} missing local file")

    thumbs_js = ROOT / "lab/thumbs.js"
    if thumbs_js.is_file():
        thumbs_text = thumbs_js.read_text(encoding="utf-8")
        for target in re.findall(r"""href:\s*['"]([^'"]+)['"]""", thumbs_text):
            if target.startswith(("http://", "https://")):
                continue
            if not resolves_root_path(target, routes):
                fail(f"lab/thumbs.js href {target!r} does not resolve to known route/file")

    md_targets = (
        [ROOT / "_pages/about.md", ROOT / "_pages/cv.md", ROOT / "_pages/notes.md"]
        + sorted((ROOT / "_portfolio").glob("*.md"))
        + sorted((ROOT / "_posts").glob("*.md"))
    )
    for md_file in md_targets:
        stripped = strip_markdown_code(md_file.read_text(encoding="utf-8"))
        for target in re.findall(r"\]\((/[^)\s]+)\)", stripped):
            if not resolves_root_path(target, routes):
                fail(f"{md_file.relative_to(ROOT)} broken internal link: {target}")


def check_html_balance() -> int:
    files = (
        [ROOT / "_pages/about.md", ROOT / "_pages/cv.md", ROOT / "_pages/notes.md"]
        + sorted((ROOT / "_portfolio").glob("*.md"))
        + sorted((ROOT / "_posts").glob("*.md"))
        + [ROOT / "lab/index.html", ROOT / "lab/orderflow/index.html"]
    )
    errors: list[str] = []
    checked = 0
    for path in files:
        if not path.is_file():
            continue
        checked += 1
        raw = path.read_text(encoding="utf-8")
        content = strip_markdown_code(raw) if path.suffix == ".md" else raw
        parser = BalanceParser(path.relative_to(ROOT))
        parser.feed(content)
        parser.close()
        errors.extend(parser.errors)
        for open_tag, open_line in parser.stack:
            errors.append(
                f"{path.relative_to(ROOT)}: unclosed <{open_tag}> opened near line {open_line}"
            )
    if errors:
        fail("HTML tag balance errors:\n  " + "\n  ".join(errors))
    return checked


def check_masthead_wiring() -> None:
    masthead = (ROOT / "_includes/masthead.html").read_text(encoding="utf-8")
    nav_match = re.search(r'<nav\s+id="site-nav"[^>]*>.*?</nav>', masthead, re.DOTALL)
    if not nav_match:
        fail("_includes/masthead.html missing <nav id=\"site-nav\">")
    nav_html = nav_match.group(0)
    buttons = re.findall(r"<button\b", nav_html)
    if len(buttons) != 1:
        fail(
            f"_includes/masthead.html <nav id=\"site-nav\"> must contain exactly 1 <button> "
            f"for greedy-navigation.js, found {len(buttons)}"
        )
    toggle_match = re.search(r'<li\s+id="theme-toggle"[^>]*>.*?</li>', nav_html, re.DOTALL)
    if not toggle_match:
        fail("_includes/masthead.html missing <li id=\"theme-toggle\">")
    toggle_html = toggle_match.group(0)
    if "<button" in toggle_html or "<a " not in toggle_html:
        fail("_includes/masthead.html #theme-toggle must use <a> rather than <button>")


def check_hygiene() -> int:
    scan_paths: list[Path] = [ROOT / "_config.yml"]
    for sub in ("_data", "_pages", "_portfolio", "_posts", "_includes", "_layouts", "_sass", "lab"):
        d = ROOT / sub
        if d.is_dir():
            scan_paths.extend(sorted(p for p in d.rglob("*") if p.is_file()))

    scanned = 0
    for path in scan_paths:
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        scanned += 1
        rel = path.relative_to(ROOT)
        for slug in STALE_SLUGS:
            if slug in text:
                fail(f"Stale template slug {slug!r} referenced in {rel}")
        for pat in SECRET_PATTERNS:
            if pat.search(text):
                fail(f"Potential secret pattern {pat.pattern!r} found in {rel}")
    return scanned


def run_all_checks() -> None:
    meta = load_yaml_metadata()
    total_fm = len(meta["pages"]) + len(meta["portfolio"]) + len(meta["posts"])
    print(
        f"[ok] YAML & front matter: _config.yml + {meta['data_count']} _data/*.yml + "
        f"{total_fm} pages/collections ({len(meta['portfolio'])} portfolio, {len(meta['posts'])} posts)"
    )

    routes = build_known_routes(meta)
    check_links_and_assets(meta, routes)
    print(f"[ok] Routes, navigation, lab links & required assets ({len(routes)} known routes)")

    checked_html = check_html_balance()
    print(f"[ok] HTML tag balance across {checked_html} key files")

    check_masthead_wiring()
    print("[ok] Masthead greedy-nav & #theme-toggle wiring")

    scanned = check_hygiene()
    print(f"[ok] Stale template & secret scan across {scanned} files")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--emit-scss",
        type=Path,
        metavar="PATH",
        help="Resolve Jekyll theme variables in assets/css/main.scss and write compilable SCSS to PATH",
    )
    args = parser.parse_args()
    if args.emit_scss is not None:
        emit_scss(args.emit_scss)
    else:
        run_all_checks()


if __name__ == "__main__":
    main()
