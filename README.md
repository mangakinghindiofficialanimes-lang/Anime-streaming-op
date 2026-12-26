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
