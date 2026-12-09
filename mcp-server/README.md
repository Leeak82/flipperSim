# FlipperSim MCP server

Drive the [Flipper Zero simulator](https://leeak82.github.io/flipperSim/) with an
AI agent. The server opens the simulator in a real browser and exposes its
buttons and screen over MCP, so an agent can press buttons and read the screen
back without hunting down source code for a feature.

## Tools

| Tool | What it does |
| --- | --- |
| `press_button` | Press one button: `up`, `down`, `left`, `right`, `ok`, `back`. `hold_ms` 700+ is a long press (BACK held ~1000ms powers the device on). Returns the screen state after the press. |
| `press_sequence` | Press several buttons in order, e.g. `["down", "down", "ok"]`. Returns the screen state after the last press. |
| `read_screen` | Read the screen as text: view, power, screen text, highlighted selection, XP, level. |
| `get_state` | Full state: screen readout plus sim URL, variant and hook version. |
| `reset_sim` | Reload the simulator (fresh state) and return the screen readout. |

Every press goes through the simulator's real keyboard handlers, so the agent
sees exactly what a human pressing the buttons would see, including long-press
behavior.

## Setup

Requires Node 18+.

```bash
npm install
```

`npm install` downloads a Chromium build for the browser driver. No other
setup is needed.

## Use with Claude Desktop

Add this to your Claude Desktop config (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "flipper-sim": {
      "command": "node",
      "args": ["/absolute/path/to/flipper-sim-mcp/server.js", "--variant", "stock"]
    }
  }
}
```

## Use with Claude Code

```bash
claude mcp add flipper-sim -- node /absolute/path/to/flipper-sim-mcp/server.js --variant stock
```

## Options

- `--variant stock|unleashed|roguemaster` (default `stock`) — which simulator
  to drive. Each variant is a separate sim page.
- `--url <sim-url>` — drive a different sim URL instead (a local copy, a
  preview build, etc.).
- `--headed` — show the browser window so you can watch the agent drive it.
- `--timeout <ms>` — page load / hook wait timeout (default 30000).

## Examples

Ask your agent things like:

- "What's on the Flipper screen right now?"
- "Open the Sub-GHz app and tell me what it shows."
- "Go back to the desktop, then open Settings and read me the Bluetooth setting."
- "Run the first training scenario and tell me when it passes."

## Notes

- Each server start opens a fresh browser profile, so the sim starts at the
  desktop with no saved progress. XP and unlocks do not carry over between
  server restarts.
- The sim page must carry the agent hooks (`window.__flipperSim`, version 1).
  The sims at https://leeak82.github.io/flipperSim/ do. The hook source is
  `sim-hook.html` — it is a small script appended to each sim page that
  exposes `press()` and `readScreen()` through the sim's own keyboard path.

## Files

- `server.js` — the MCP server (stdio transport).
- `package.json` — dependencies (`@modelcontextprotocol/sdk`, `playwright`).
- `sim-hook.html` — the hook injected into each simulator page.
- `test-client.js` — end-to-end test: spawns the server over stdio and drives
  the stock sim through a full press/read cycle.
