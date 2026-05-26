# Hunter 5 Stock Agent

This repo contains a reusable version of `Hunter_5_Any_Stock.ipynb` as a Python agent.

## Web Link

```powershell
cd C:\Users\suboy\my-ai-project\Stock_Agents
npm start
```

Then open:

```text
http://127.0.0.1:3000
```

The local web app keeps the refresh token on the server side and does not show the token-file path in the browser.

To use another token file:

```powershell
cd C:\Users\suboy\my-ai-project\Stock_Agents
$env:HUNTER_TOKEN_FILE="C:\path\to\refresh_token.txt"
npm start
```

## Run

```powershell
cd C:\Users\suboy\my-ai-project\Stock_Agents
pip install -r requirements.txt
python -m hunter_agent.hunter_5_agent BITI --token-file "C:\path\to\refresh_token.txt"
```

For JSON output:

```powershell
python -m hunter_agent.hunter_5_agent BITI --token-file "C:\path\to\refresh_token.txt" --json
```

The agent refreshes the token, fetches five candle intervals, computes MACD 12/26/9, and reports the same five-timeframe verdict from the original notebook.
