# Mobile public search

Deploy this directory as a standalone Vercel project using the **Other** preset. The Python Function exposes only `POST /api/search` and browser preflight. No API keys, user sessions or database are required. Deploy separately from the GitHub Pages archive. When changing hosts, update `ORIGIN` in `api/search.py`, the exact endpoint in `web/search.js` and the CSP in `web/search.html`.

The JSON request has a required `q` (1–100 characters) and an optional boolean `recent`. The service calls the pinned CLI library in anonymous mode with query fallback disabled. It returns up to 12 public posts using four fields per item (`user`, `code`, `text`, `time`). The mobile page builds links only to Threads.

The function does not persist queries or archive data. Standard hosting and upstream request metadata may still be processed. CORS is limited to the Pages origin. Capacity guards allow 4 concurrent requests and 30 requests per minute per warm instance. These limits are best effort, not an account-wide quota. The offline archive keeps its separate `connect-src 'none'` policy.
