# Diagnosis My Stock Mobile App

Installable mobile app (PWA) for Hunter 5 scans.

## Local Run

```powershell
cd C:\Users\suboy\my-ai-project\Stock_Agents\mobile_app
$env:PORT=3010
npm start
```

Open:

```text
http://127.0.0.1:3010
```

## Public Use (Phone Download)

To let other people install and use it on their own phones, host this folder on a real HTTPS server.
Once hosted, they open your URL and tap "Add to Home Screen" / "Install App".

Required server environment variables:

```text
HUNTER_REFRESH_TOKEN=<your refresh token>
HUNTER_AUTH_ENDPOINT=https://login.questrade.com/oauth2/token
APP_INVITE_CODE=<your share code>
```

Optional:

```text
HOST=0.0.0.0
```

Notes:
- `HUNTER_REFRESH_TOKEN` is supported directly; no token file is required on the hosted server.
- If both `HUNTER_REFRESH_TOKEN` and token-file config exist, env var token is used first.
- Keep your invite code and refresh token secret.

## Render Deploy (Recommended)

1. Push `Stock_Agents` to GitHub.
2. In Render, create a new Blueprint and select that repo.
3. Render reads [`render.yaml`](./render.yaml) and creates the service automatically.
4. In Render service settings, set secret env vars:
   - `HUNTER_REFRESH_TOKEN`
   - `APP_INVITE_CODE`
5. Deploy and share the HTTPS app URL.

## Other Hosts

1. Create a Node web service from `mobile_app`.
2. Build command: `npm install`
3. Start command: `npm start`
4. Set required env vars listed above.
