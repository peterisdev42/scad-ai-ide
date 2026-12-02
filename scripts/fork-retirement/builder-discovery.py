"""Run Builder discovery with GET-only GitHub API access through the local gh session."""

import importlib
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.error import HTTPError

ALLOWED = re.compile(r'^repos/(?:openscad/openscad|peterisdev42/openscad-cli-builder)/'
                     r'(?:releases(?:/latest|/tags/[A-Za-z0-9.-]+)?|actions/workflows/openscad-cli\.yml/runs)'
                     r'(?:\?[A-Za-z0-9=&_-]+)?$')


def get_api(path):
    if not ALLOWED.fullmatch(path):
        raise RuntimeError(f'Unexpected Builder discovery GET endpoint: {path}')
    result = subprocess.run(['gh', 'api', '--method', 'GET', path], capture_output=True,
                            text=True, timeout=65, check=False)
    if result.returncode:
        match = re.search(r'\(HTTP (\d{3})\)', result.stderr)
        if match:
            raise HTTPError('https://api.github.com/' + path, int(match[1]), 'GitHub API failure', {}, None)
        raise RuntimeError('GitHub CLI read failed: ' + result.stderr.strip())
    return json.loads(result.stdout)


if __name__ == '__main__':
    (builder,) = sys.argv[1:]
    sys.path.insert(0, str(Path(builder) / 'scripts/openscad-ci'))
    upstream = importlib.import_module('upstream_versions')
    upstream.api = get_api
    discovery = importlib.import_module('discover_upstream')
    sys.argv = ['discover_upstream.py']
    discovery.main()
