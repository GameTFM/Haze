# Haze laptop bridge

Optional local helper for Copilot's laptop actions. It binds to `127.0.0.1`, requires the token printed at startup, and only accepts requests from the Haze preview origin.

```bash
node haze-agent/agent.mjs
```

Copy the token. In Haze, open Copilot → the laptop button → paste the token → **Connect**.

It can open a URL, open Notepad, Calculator, File Explorer, Settings or Terminal, open Downloads, Desktop or Documents, and lock the screen. It does not run shell commands, read arbitrary files, or control the mouse and keyboard.

Set `HAZE_BRIDGE_DRY_RUN=1` to test the UI without opening anything. Set `HAZE_BRIDGE_PORT` if port `8799` is taken, and update the address in the Copilot bridge panel to match.
