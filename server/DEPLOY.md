# Render / Railway deployment config
# Build command: npm install && npx prisma generate && npm start
# Start command: node src/index.js

# Health check path: /health

## Messaging extras

- **Image messages** upload to Cloudinary when `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` are set. Without them images are written to `server/uploads/` and served from `/uploads` (fine for local development; use Cloudinary in production since the filesystem is ephemeral).
- **Push notifications** need VAPID keys. Set `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (and optionally `VAPID_SUBJECT`, a `mailto:` or https URL). If they are not set, the server generates one pair on first boot and keeps it in the `Setting` table.
- Web push only works on a secure origin: `https://` or `http://localhost`. iOS Safari delivers it only to a site added to the home screen.
