"""Build the demo and put it on Modal.

python3 demo/deploy.py build    build the app and the portal into demo/dist
python3 demo/deploy.py run      run it here, at http://localhost:8140
python3 demo/deploy.py keys     send the AI keys from .env to the Modal Secret
python3 demo/deploy.py up       all of the above, then deploy
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEMO = ROOT / 'demo'
SENT = ('GEMINI_MODEL', 'GEMINI_API_KEY', 'GEMINI_PROJECT_ID', 'GEMINI_API_KEY_2', 'GEMINI_PROJECT_ID_2', 'GEMINI_API_KEY_3',
        'GEMINI_PROJECT_ID_3', 'GROQ_FALLBACK_ENABLED', 'GROQ_API_KEY', 'GROQ_MODEL')


def build():
    env = {**os.environ, 'EXPO_PUBLIC_DEMO': '1', 'EXPO_PUBLIC_API_URL': '/api/v1', 'EXPO_PUBLIC_STORE_URL': '/shop-link', 'CI': '1'}
    subprocess.run(['npx', 'expo', 'export', '--platform', 'web', '--clear', '--output-dir', str(DEMO / 'dist/app')],
                   cwd=ROOT / 'frontend', env=env, check=True)
    subprocess.run([str(ROOT / 'backend/.venv/bin/python'), str(DEMO / 'export_workflow.py')], cwd=ROOT,
                   env={**os.environ, 'PYTHONPATH': str(ROOT / 'backend')}, check=True)
    if not (DEMO / 'web/node_modules').exists():
        subprocess.run(['npm', 'ci'], cwd=DEMO / 'web', check=True)
    subprocess.run(['npm', 'run', 'build'], cwd=DEMO / 'web', check=True)
    if not (DEMO / 'dist/web/ui/media/film.mp4').exists():
        print('Note: demo/web/public/ui/media/film.mp4 is missing, so the film page will be empty.')


def run():
    env = {**os.environ, 'PYTHONPATH': f"{ROOT / 'backend'}:{DEMO}"}
    subprocess.run([str(ROOT / 'backend/.venv/bin/uvicorn'), 'demo_server.main:app', '--port', '8140'], cwd=DEMO, env=env)


def keys():
    found = dict(re.findall(r'^[ \t]*([A-Z][A-Z0-9_]*)[ \t]*=[ \t]*(.*?)[ \t]*$', (ROOT / '.env').read_text('utf-8'), re.M))
    values = {name: found[name].strip('"\'') for name in SENT if found.get(name, '').strip('"\'')}
    if 'GEMINI_API_KEY' not in values:
        sys.exit('GEMINI_API_KEY is missing from .env')
    with tempfile.NamedTemporaryFile('w', suffix='.json') as file:  # readable by this account only
        json.dump(values, file)
        file.flush()
        subprocess.run(['modal', 'secret', 'create', 'sellerpilot-demo', '--from-json', file.name, '--force'],
                       check=True, stdout=subprocess.DEVNULL)
    print('Sent:', ', '.join(values))


def up():
    build()
    keys()
    subprocess.run(['modal', 'deploy', str(DEMO / 'modal_app.py')], cwd=ROOT, check=True)


if __name__ == '__main__':
    actions = {'build': build, 'run': run, 'keys': keys, 'up': up}
    if len(sys.argv) != 2 or sys.argv[1] not in actions:
        sys.exit(__doc__)
    actions[sys.argv[1]]()
