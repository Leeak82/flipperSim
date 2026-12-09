#!/usr/bin/env node
// FlipperSim MCP server — drives the Flipper Zero simulator in a real browser
// and exposes its buttons + screen to an MCP client (Claude Desktop, Claude
// Code, or any MCP host). The sim page must carry the agent hooks
// (window.__flipperSim); the stock / Unleashed / RogueMaster sims at
// https://leeak82.github.io/flipperSim/ do (see sim-hook.html).
import { chromium } from 'playwright';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const VARIANTS = {
  stock: 'https://leeak82.github.io/flipperSim/stock/',
  unleashed: 'https://leeak82.github.io/flipperSim/unleashed/',
  roguemaster: 'https://leeak82.github.io/flipperSim/roguemaster/',
};
const BUTTONS = ['up', 'down', 'left', 'right', 'ok', 'back'];

function parseArgs(argv) {
  const out = { variant: 'stock', url: null, headed: false, timeout: 30000 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--headed') out.headed = true;
    else if (a === '--url') out.url = argv[++i];
    else if (a === '--variant') out.variant = argv[++i];
    else if (a === '--timeout') out.timeout = Number(argv[++i]) || 30000;
  }
  if (!VARIANTS[out.variant]) throw new Error(`unknown variant "${out.variant}" (stock, unleashed, roguemaster)`);
  out.url = out.url || VARIANTS[out.variant];
  return out;
}

const opts = parseArgs(process.argv);
let browser = null;
let page = null;

async function ensurePage() {
  if (page) return page;
  browser = await chromium.launch({ headless: !opts.headed, args: ['--no-sandbox'] });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(opts.url, { waitUntil: 'domcontentloaded', timeout: opts.timeout });
  try {
    await page.waitForFunction(() => window.__flipperSim && window.__flipperSim.version === 1, { timeout: opts.timeout });
  } catch {
    throw new Error('sim loaded but agent hooks (window.__flipperSim) are missing — this sim build is too old. Use the current sim at ' + opts.url);
  }
  return page;
}

async function shutdown() {
  try { if (browser) await browser.close(); } catch { /* already closed */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readScreen(p) {
  return await p.evaluate(() => window.__flipperSim.readScreen());
}

async function press(p, button, holdMs) {
  const b = String(button || '').toLowerCase();
  if (!BUTTONS.includes(b)) throw new Error(`unknown button "${button}" — use one of: ${BUTTONS.join(', ')}`);
  const hold = Math.max(0, Math.min(3000, holdMs | 0));
  await p.evaluate(([btn, h]) => window.__flipperSim.press(btn, h), [b, hold]);
  await sleep(150);
  return await readScreen(p);
}

function text(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }] };
}
function err(message) {
  return { content: [{ type: 'text', text: 'Error: ' + message }], isError: true };
}

const TOOLS = [
  {
    name: 'press_button',
    description: 'Press one Flipper button: up, down, left, right, ok, back. Short press by default; hold_ms 700+ is a long press (BACK held ~1000ms powers the device on). Returns the screen state after the press.',
    inputSchema: {
      type: 'object',
      properties: {
        button: { type: 'string', enum: BUTTONS },
        hold_ms: { type: 'number', minimum: 0, maximum: 3000 },
      },
      required: ['button'],
    },
  },
  {
    name: 'press_sequence',
    description: 'Press several buttons in order, e.g. ["down", "down", "ok"]. Each entry is a button name or {button, hold_ms}. Returns the screen state after the last press.',
    inputSchema: {
      type: 'object',
      properties: {
        buttons: {
          type: 'array',
          items: {
            anyOf: [
              { type: 'string' },
              { type: 'object', properties: { button: { type: 'string' }, hold_ms: { type: 'number' } }, required: ['button'] },
            ],
          },
        },
      },
      required: ['buttons'],
    },
  },
  {
    name: 'read_screen',
    description: 'Read the Flipper screen as text: current view, power, screen text, highlighted selection, XP and level.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_state',
    description: 'Full simulator state: screen readout plus the sim URL, variant and hook version.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'reset_sim',
    description: 'Reload the simulator page (fresh state) and return the screen readout.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const server = new Server({ name: 'flipper-sim-mcp', version: '1.0.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  try {
    const p = await ensurePage();
    const args = req.params.arguments || {};
    switch (req.params.name) {
      case 'press_button':
        return text(await press(p, args.button, args.hold_ms));
      case 'press_sequence': {
        let state = null;
        for (const item of args.buttons || []) {
          const b = typeof item === 'string' ? item : item.button;
          const h = typeof item === 'string' ? 0 : item.hold_ms;
          state = await press(p, b, h);
          await sleep(120);
        }
        return text(state || (await readScreen(p)));
      }
      case 'read_screen':
        return text(await readScreen(p));
      case 'get_state': {
        const s = await readScreen(p);
        return text({ ...s, url: opts.url, variant: opts.variant, hookVersion: 1 });
      }
      case 'reset_sim': {
        await p.reload({ waitUntil: 'domcontentloaded' });
        await p.waitForFunction(() => window.__flipperSim && window.__flipperSim.version === 1, { timeout: opts.timeout });
        await sleep(200);
        return text(await readScreen(p));
      }
      default:
        return err('unknown tool: ' + req.params.name);
    }
  } catch (e) {
    return err(e && e.message ? e.message : String(e));
  }
});

await server.connect(new StdioServerTransport());
