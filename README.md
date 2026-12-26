# Kryzowatch

A responsive anime catalogue and streaming platform starter with user accounts, watchlists, an admin dashboard, episode management and short-lived playback access tickets.

## Requirements
- Node.js 20+
- npm

## Run locally
1. Copy `.env.example` to `.env`.
2. Set unique random values for `JWT_SECRET` and `PLAYBACK_SECRET`.
3. Set a strong `ADMIN_PASSWORD` and your admin email.
4. Run `npm install`, then `npm start`.
5. Open http://localhost:3000. Admin panel: http://localhost:3000/admin.html.

The first startup creates the SQLite database and bootstraps the admin account if it does not already exist.

## Features
- Searchable anime catalogue and genre filters
- Registration, login and bcrypt password hashing
- User watchlists
- Admin-only anime and episode CRUD endpoints
- Short-lived, signed playback tickets bound to a user and episode
- Helmet security headers, configurable CORS, request limits and rate limiting
- Security audit events

## Important security and media notes
This project uses standard, layered application security controls; it does **not** contain 20 independent encryption layers and does not claim to provide commercial DRM. A signed ticket protects access to the playback endpoint but cannot make a third-party media URL impossible to inspect or prevent screen recording. Commercial protected playback requires a licensed DRM provider and compatible Widevine/FairPlay/PlayReady integration.

Only add media that you own or are authorised to distribute. Store authorised HTTPS playback URLs in the admin panel. Never commit secrets or media keys. Use HTTPS in production, set exact allowed origins, rotate secrets and back up the database.

## API overview
- `GET /api/anime` catalogue
- `GET /api/anime/:id` details and episodes
- `POST /api/auth/register`, `POST /api/auth/login`
- `GET/POST/DELETE /api/me/watchlist`
- `POST /api/playback/ticket` authenticated short-lived ticket
- `GET /api/playback/:ticket` ticket validation and playback redirect
- Admin: `/api/admin/anime`, `/api/admin/anime/:id`, `/api/admin/episodes`

## Deployment
Deploy on a Node.js host with persistent disk storage for SQLite, set all environment variables, use HTTPS, and configure the host's health checks for `/api/health`. For multi-instance production deployments, replace SQLite with a managed database and use a shared session/rate-limit store.


## Encrypted Telegram database backups
The live SQLite database must remain on the hosting server's persistent disk. Kryzowatch can send an AES-256-GCM encrypted snapshot to a **private Telegram database channel** every 60 seconds, but uploads only when the database content has changed. This avoids flooding the channel with identical copies.

Configure these server environment variables (never put them in GitHub or browser code):
- `TELEGRAM_BOT_TOKEN`: token from your Telegram bot.
- `TELEGRAM_DATABASE_CHANNEL_ID`: numeric channel ID (normally starts with `-100`); add the bot to the private channel and grant permission to post.
- `BACKUP_ENCRYPTION_KEY`: base64-encoded 32-byte key. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

The scheduler makes a backup at startup and then checks every minute. If nothing changed, it skips the upload. The encrypted file format begins with `KRYZOWATCH1`, followed by the 12-byte nonce, 16-byte authentication tag and encrypted SQLite snapshot. Keep the encryption key somewhere separate and secure: **without it, backups cannot be restored**. Do not send bot tokens or encryption keys in chat or commit them to the repository.

This is an encrypted backup implementation, not a live database hosted by Telegram. Telegram Bot API upload limits, hosting disk persistence, network availability and backup retention still apply. Test restore procedures before relying on backups. Only store account data you are authorised to process, and protect backups because they contain personal information.


## Expanded platform features

- User profiles with display name, avatar URL and short bio.
- Continue-watching history and a progress API for player integrations.
- Personalised discovery endpoint based on catalogue popularity and watchlist exclusions.
- Admin membership controls for manually managed plans. No card or payment data is collected; connect a compliant payment provider before selling subscriptions.
- Revocable login sessions and an admin security activity feed.
- Optional Telegram media-channel upload API (`POST /api/admin/media`, multipart field `file`, kind `poster`, `banner` or `episode`). Uploads are limited to 20 MB and require `TELEGRAM_MEDIA_CHANNEL_ID` as well as the bot token. Media uploads are stored as Telegram file references in the local database.

### Restore an encrypted database backup

1. Stop the Kryzowatch server.
2. Download the encrypted `.kwb` backup document from the private Telegram database channel using Telegram.
3. Keep a copy of the current database and run `BACKUP_ENCRYPTION_KEY='your-key' node restore-backup.js ./backup.kwb ./data/kryzowatch.db`.
4. Restart the server and verify the catalogue and accounts.

The restore utility validates the AES-GCM authentication tag and SQLite integrity, and preserves a timestamped copy of the previous database. Restore is intentionally an offline operator action, not an unauthenticated web endpoint. Existing older login tokens are invalidated when the session table is introduced; users may need to sign in again.
