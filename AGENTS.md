# Classroom coordination looper

- `public/personal/index.html` is the Hebrew RTL participant activity. Netlify also serves it at `/`.
- `public/facilitator/index.html` is the protected workshop comparison surface. Both pages share `public/assets/app.css`. Use semantic controls and keep Hebrew copy and RTL layout consistent.
- `public/assets/catalog.mjs` is the single source of truth for track names and stable IDs. An `initial` level marks a fixed track. Both the browser and the server use this catalog.
- `public/assets/personal.mjs` keeps baseline levels separate from move mixes. The whole participant state (name, school, tracks, moves, steps) is synced live with PUT; the facilitator board hides names until the facilitator presses ״שם״. `public/assets/audio.mjs` owns playback and canvas rendering.
- `netlify/functions/workshop.mts` accepts live participant state and serves the board after server-side passcode authentication. Carry only opaque values in cookies and never expose the facilitator code. Names stay hidden on the board by default and in presentation mode.
- `db/schema.ts` defines persistent tables and `db/index.ts` connects via the Drizzle Netlify Database adapter. Regenerate and include the migration for schema changes. Use `npm ci` and `netlify dev --port 8889` for local work.
