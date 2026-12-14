# Self-host Oh! About

[README](../README.md) · [한국어](self-hosting.ko.md)

Run an instance for your team, or use a loopback instance to try the server and verify the client setup. The server uses Node.js 22, SQLite and a folder for attachments. Each user's agent runs on their Mac.

## Try it locally

From the repository root, start a server that listens on loopback.

```sh
cd server
npm ci
HOST=127.0.0.1 npm start
```

In another terminal, verify the response contains `"healthy":true`.

```sh
curl -fsS http://localhost:4610/api/health
```

Open [http://localhost:4610/install](http://localhost:4610/install) for this instance's installation page. On a fresh server the page has no app archive until you publish your own release. The development app works before an archive is available. From the repository root on an Apple Silicon Mac, run:

```sh
cd app
npm ci
ROOM_USER_DATA="$(mktemp -d)" ROOM_SERVER_URL=http://localhost:4610 npm start
```

The first account on a new database becomes the server administrator. With the default local settings and no mail transport, the server accepts signup without an email code. Later accounts follow this instance's approval settings. By default the database is `server/data/rooms-v2.db`. To keep a separate test instance, set `ROOM_DB` to a new database path and `PORT` to a free port.

## Run a local container

Use Docker from the repository root. The host port binds to loopback and the named volume keeps the database and attachments between container runs.

```sh
docker build -t ohabout-server ./server
docker run --rm --name ohabout-local \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:4610:4610 -v ohabout-local-data:/data ohabout-server
```

Use the same health check and development client as above. Stop the native server first if you already used port 4610.

## Run a team server

- Put the container behind an HTTPS reverse proxy such as Caddy and keep persistent storage mounted at `/data`. Set `PUBLIC_URL` to the address your clients use, configure `ALLOWED_HOSTS` and set `TRUST_PROXY` and `TRUSTED_PROXY_IPS` for your proxy topology.
- For an internet-facing server, configure `PUBLIC_MODE=1`, HTTPS, the trusted proxy and AWS SES (`MAIL_TRANSPORT=ses`, `MAIL_FROM`). Signup uses email verification and account approval follows the server's policy. Create the first administrator before handing the server address to the team.
- Publish your own team build by setting `PUBLIC_SITE_ORIGIN` in `app/core/brand.mjs` before building the client. A distributable Mac release needs your release key, Developer ID signing and Apple notarization. Publish its ZIP and signed version manifest in the server's downloads directory so its installation page can offer the app.
- Back up the persistent database, attachments and the associated files used for restoring the instance. Keep an off-host copy and rehearse a restore before relying on it.

The [server operations guide (Korean)](../server/deploy.md) covers proxy setup, environment variables, mail verification, release signing and publishing, monitoring, backup and restore.
