"""Usage: python3 zharf/i18n/catalogs-after-sync.py <repo> <main ref, e.g. origin/main> web desktop

After merging an upstream sync: regenerate en.json from the merged source, then give every
other locale (not fa, which fa.ts rekey handles) upstream's entries plus the fork's own, which the
fork keeps as English copies, matched by English text from main's catalogs."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

repo = Path(sys.argv[1])
main_ref = sys.argv[2]  # e.g. origin/main


def git_json(ref, path):
    out = subprocess.run(["git", "-C", str(repo), "show", f"{ref}:{path}"], capture_output=True, text=True)
    return json.loads(out.stdout) if out.returncode == 0 else {}


def norm(value):
    return re.sub(r"\s+", " ", json.dumps(value, ensure_ascii=False))


for app in sys.argv[3:]:
    app_dir = repo / "apps" / app
    config = json.loads((app_dir / "gt.config.json").read_text())
    catalogs = app_dir / Path(config["files"]["gt"]["output"]).parent
    with tempfile.TemporaryDirectory() as tmp:
        tmp_config = Path(tmp) / "gt.config.json"
        tmp_config.write_text(json.dumps({**config, "locales": [], "files": {"gt": {"output": f"{tmp}/[locale].json"}}}))
        run = subprocess.run(["node", "node_modules/gt/bin/main.js", "generate", "--config", str(tmp_config)],
                             cwd=app_dir, capture_output=True, text=True)
        if run.returncode != 0:
            sys.exit(f"{app}: gt generate failed\n{run.stdout}{run.stderr}")
        en = json.loads((Path(tmp) / "en.json").read_text())
    (catalogs / "en.json").write_text(json.dumps(en, indent=2, ensure_ascii=False) + "\n")
    rel = catalogs.relative_to(repo)
    main_en = git_json(main_ref, f"{rel}/en.json")
    old_key_by_text = {}
    for key, value in main_en.items():
        old_key_by_text.setdefault(norm(value), key)
    for locale in config["locales"]:
        if locale == "fa":
            continue
        path = catalogs / f"{locale}.json"
        current = json.loads(path.read_text()) if path.exists() else {}
        main_locale = git_json(main_ref, f"{rel}/{locale}.json")
        out, kept, carried, english = {}, 0, 0, 0
        for key, value in en.items():
            if key in current:
                out[key] = current[key]
                kept += 1
                continue
            old = old_key_by_text.get(norm(value))
            if old is not None and old in main_locale:
                out[key] = main_locale[old]
                carried += 1
            else:
                out[key] = value
                english += 1
        path.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
        print(f"{app} {locale}: {kept} upstream, {carried} from main, {english} English copies, "
              f"{len(current) - kept} dropped")
    print(f"{app} en: {len(en)} keys")
    # Upstream commits its catalogs formatted (short arrays on one line).
    subprocess.run([str(repo / "node_modules/.bin/vp"), "fmt", str(catalogs)], cwd=repo, check=True,
                   capture_output=True)
