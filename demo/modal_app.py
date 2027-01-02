"""The public demo on Modal: portal, app, API, Live and store at one address. Run it with demo/deploy.py.

AI keys live in the Modal Secret "sellerpilot-demo", never in the image.
"""
from pathlib import Path

import modal

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SKIP = ['**/__pycache__', '**/.*', '**/*.pyc', '**/*.db*', '**/*.sqlite*']

app = modal.App('sellerpilot-demo')
image = (
    modal.Image.debian_slim(python_version='3.11')
    .add_local_file(ROOT / 'backend/requirements-dev.lock', '/srv/requirements.lock', copy=True)
    .run_commands('pip install --no-cache-dir -r /srv/requirements.lock')
    .env({'PYTHONPATH': '/srv/backend:/srv/demo'})
    .add_local_dir(ROOT / 'backend/alembic', '/srv/backend/alembic', copy=True, ignore=SKIP)
    .add_local_file(ROOT / 'backend/alembic.ini', '/srv/backend/alembic.ini', copy=True)
    .add_local_dir(HERE / 'dist', '/srv/demo/dist', copy=True, ignore=['**/.*'])
    .add_local_dir(ROOT / 'backend/app', '/srv/backend/app', copy=True, ignore=SKIP)
    .add_local_dir(HERE / 'demo_server', '/srv/demo/demo_server', copy=True, ignore=SKIP)
)


@app.cls(
    image=image,
    cpu=1,
    memory=2048,
    secrets=[modal.Secret.from_name('sellerpilot-demo')],
    region=['ap-south', 'ap-southeast'],
    routing_region='ap-south',
    min_containers=0,
    max_containers=1,  # rooms and limits live in this one machine's memory
    scaledown_window=900,
    timeout=900,
    enable_memory_snapshot=True,
)
@modal.concurrent(max_inputs=200)
class Web:
    @modal.enter(snap=True)
    def load(self):
        from demo_server.main import app as site
        self.site = site

    @modal.asgi_app(label='sellerpilot')
    def web(self):
        return self.site
