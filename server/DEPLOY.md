# Render / Railway deployment config
# Build command: npm install && npx prisma generate && npm start
# Start command: node src/index.js

# Health check path: /health

## Messaging extras

- **Image messages are stored in the database.** The bytes live in the `Image` table and are served from `GET /api/messages/images/:id`, so a photo survives a redeploy and a restart. Cloudinary and `server/uploads` are no longer used for message photos (post images and older `/uploads/...` messages still work). Uploads are capped at 10 MB by multer and the browser shrinks photos to 1600 px before sending; an upload that never becomes a message is deleted after 24 hours.
- **Presence** follows the socket connection: a user is online while at least one of their sockets is connected. `SOCKET_PING_INTERVAL` (default 25000 ms) and `SOCKET_PING_TIMEOUT` (default 20000 ms) decide how quickly a crashed tab or a dead network is noticed; with the defaults a silent disconnect shows as offline within about 45 seconds.
- **Run the migration** (`npx prisma migrate deploy`) before starting the new server: it adds the `Image` table.
- **Push notifications** need VAPID keys. Set `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (and optionally `VAPID_SUBJECT`, a `mailto:` or https URL). If they are not set, the server generates one pair on first boot and keeps it in the `Setting` table.
- Web push only works on a secure origin: `https://` or `http://localhost`. iOS Safari delivers it only to a site added to the home screen.
