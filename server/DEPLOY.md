# Render / Railway deployment config
# Build command: npm ci && npx prisma generate
# Pre-deploy command (where available): npx prisma migrate deploy
# Start command: npm start
# Without a pre-deploy phase, apply the migrations before starting a new build.

# Health check path: /health

## Messaging extras

- **Image messages are stored in the database.** The bytes live in the `Image` table and are served from `GET /api/messages/images/:id`, so a photo survives a redeploy and a restart. Cloudinary and `server/uploads` are no longer used for message photos (post images and older `/uploads/...` messages still work). Uploads are capped at 10 MB by multer and the browser shrinks photos to 1600 px before sending; an upload that never becomes a message is deleted after 24 hours.
- **Presence** follows the socket connection: a user is online while at least one of their sockets is connected. `SOCKET_PING_INTERVAL` (default 25000 ms) and `SOCKET_PING_TIMEOUT` (default 20000 ms) decide how quickly a crashed tab or a dead network is noticed; with the defaults a silent disconnect shows as offline within about 45 seconds.
- **Run the migration** (`npx prisma migrate deploy`) before starting the new server. The migrations add image storage and the nullable parent link for replies. The reply migration can run while the prior server version is still in service.
- **Push notifications** need VAPID keys. Set `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (and optionally `VAPID_SUBJECT`, a `mailto:` or https URL). If they are not set, the server generates one pair on first boot and keeps it in the `Setting` table.
- Web push only works on a secure origin: `https://` or `http://localhost`. iOS Safari delivers it only to a site added to the home screen.

## Video calls

- Two browsers with a live Socket.IO connection negotiate a one-to-one WebRTC call. A recipient must have sent the caller a message before they can be rung. Only the browser tabs that place and accept the call receive SDP and ICE candidates. Call state is in memory: use one API instance with this implementation.
- The client uses Cloudflare's STUN server (`stun:stun.cloudflare.com:3478`). There is no TURN relay. Direct ICE paths can fail on symmetric NAT or restrictive networks. Cameras and microphones require HTTPS or localhost and both participants must grant permission.
- For TURN, issue short-lived relay credentials from an authenticated backend, not a long-lived key in the frontend bundle. Cloudflare Realtime currently lists 1,000 GB of free monthly egress shared with its SFU, then $0.05 per GB ([pricing](https://developers.cloudflare.com/realtime/sfu/platform/pricing/)).
