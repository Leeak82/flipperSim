// End-to-end test for the FlipperSim MCP server.
// Spawns server.js over stdio, drives the locally served stock sim through a
// full press/read cycle, and asserts each step. Usage:
//   node test-client.js [sim-url]
// Defaults to http://127.0.0.1:8123/stock/ — serve the hooked sim first, e.g.:
//   cd ~/workspace/goals/flipper-zero-simulator/files/github-pages-export
//   python3 -m http.server 8123
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const url = process.argv[2] || 'http://127.0.0.1:8123/stock/';
let failures = 0;
function check(name, cond, detail) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''));
  if (!cond) failures++;
}
function parse(result) {
  const text = (result.content || []).map((c) => c.text || '').join('\n');
  try {
    return JSON.parse(text);
  } catch {
    return { _raw: text };
  }
}

const transport = new StdioClientTransport({
  command: 'node',
  args: ['server.js', '--url', url],
  cwd: new URL('.', import.meta.url).pathname,
  stderr: 'inherit',
});
const client = new Client({ name: 'flipper-sim-mcp-test', version: '1.0.0' }, { capabilities: {} });
await client.connect(transport);

async function call(name, args) {
  const res = await client.callTool({ name, arguments: args || {} });
  if (res.isError) throw new Error(name + ' error: ' + JSON.stringify(res.content));
  return parse(res);
}

try {
  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name).sort();
  check('tools listed', ['get_state', 'press_button', 'press_sequence', 'read_screen', 'reset_sim'].every((n) => names.includes(n)), names.join(', '));

  const s0 = await call('get_state');
  check('starts powered on at desktop', s0.power === true && s0.view === 'desktop', JSON.stringify(s0));
  check('screen text present', typeof s0.screenText === 'string' && s0.screenText.length > 0, s0.screenText);

  const s1 = await call('press_button', { button: 'ok' });
  check('OK from desktop opens main menu', s1.view === 'mainmenu', JSON.stringify(s1));

  const s2 = await call('press_button', { button: 'down' });
  check('DOWN moves selection', s2.selected !== null && s2.selected !== s1.selected, `was ${s1.selected}, now ${s2.selected}`);

  const s3 = await call('press_sequence', { buttons: ['down', 'down', 'ok'] });
  check('sequence leaves the menu', s3.view !== 'mainmenu', JSON.stringify(s3));

  const s4 = await call('press_button', { button: 'back' });
  check('BACK returns toward menu/desktop', ['mainmenu', 'desktop', 'submenu'].includes(s4.view), JSON.stringify(s4));

  const s5 = await call('reset_sim');
  check('reset returns to desktop', s5.view === 'desktop' && s5.power === true, JSON.stringify(s5));

  const p1 = await call('press_button', { button: 'back', hold_ms: 1000 });
  check('long BACK opens power screen', p1.view === 'power', JSON.stringify(p1));
  const p2 = await call('press_button', { button: 'right' });
  check('RIGHT on power screen powers off', p2.power === false && p2.view === 'off', JSON.stringify(p2));
  const p3 = await call('press_button', { button: 'back', hold_ms: 1000 });
  check('long BACK powers back on', p3.power === true && (p3.view === 'boot' || p3.view === 'desktop'), JSON.stringify(p3));

  try {
    await call('press_button', { button: 'sideways' });
    check('bad button rejected', false, 'no error thrown');
  } catch (e) {
    check('bad button rejected', /unknown button/.test(e.message), e.message);
  }
} finally {
  await client.close();
}
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
