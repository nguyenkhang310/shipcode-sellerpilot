# SellerPilot public demo

One server at one address: the portal, the real Expo app at `/app`, its API and Live, and a small store.
Every visitor gets a private sample shop, deleted 45 minutes after the last use. All shop data is made up.

| Path | What it is |
| --- | --- |
| `demo_server/` | Rooms, limits, sample shop and routes around `backend/app` |
| `web/` | The portal (Vite, React) |
| `export_workflow.py` | Writes the agent configuration JSON from the code |
| `modal_app.py`, `deploy.py` | Hosting on Modal |

```sh
python3 demo/deploy.py build    # needs `npm ci` and backend/.venv
python3 demo/deploy.py run      # http://localhost:8140
python3 demo/deploy.py up       # build, send AI keys, deploy
PYTHONPATH=backend:demo backend/.venv/bin/pytest demo/tests
```

Limits per shop and day: 60 questions, 12 photo listings, 10 Live minutes. They are in `demo_server/limits.py`.
The film (`web/public/ui/media/film.mp4`) is too large for Git and is only on the public demo.
