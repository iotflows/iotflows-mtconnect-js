const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { parseHeader, parseObservations } = require('../src/xml');
const { Machine } = require('../src/machine');
const { MTConnectAgent } = require('../src');

// Real responses captured from https://demo.mtconnect.org
const CURRENT = fs.readFileSync(path.join(__dirname, 'fixtures/current.xml'), 'utf8');
const SAMPLE = fs.readFileSync(path.join(__dirname, 'fixtures/sample.xml'), 'utf8');

test('parseHeader reads sequences, and returns null for an MTConnectError', () => {
  assert.deepStrictEqual(parseHeader(SAMPLE), {
    instanceId: '1791887049',
    nextSequence: 192660809,
    lastSequence: 192660808,
  });
  assert.strictEqual(parseHeader('<MTConnectError><Header instanceId="1"/><Errors/></MTConnectError>'), null);
});

test('parseObservations reads every device, sorted by sequence, including empty elements', () => {
  const observations = parseObservations(CURRENT);
  assert.deepStrictEqual([...new Set(observations.map((o) => o.device))].sort(), ['Mazak', 'OKUMA']);
  assert.deepStrictEqual(
    observations.map((o) => o.sequence),
    observations.map((o) => o.sequence).sort((a, b) => a - b)
  );
  const comment = observations.find((o) => o.dataItemId === 'program_cmt');
  assert.strictEqual(comment.value, '');
  assert.strictEqual(comment.subType, 'MAIN');
});

function machineFrom(xml, name, options) {
  const observations = parseObservations(xml);
  const machine = new Machine(name, options);
  machine.selectDataItems(observations);
  observations.filter((o) => o.device === name).forEach((o) => machine.apply(o, false));
  return machine;
}

const obs = (type, dataItemId, value) => ({ type, dataItemId, value });

test('Machine follows the right data items, skipping unwanted subTypes', () => {
  const mazak = machineFrom(CURRENT, 'Mazak');
  assert.deepStrictEqual(mazak.dataItems, {
    Execution: 'execution',
    ControllerMode: 'mode',
    PartCount: 'PartCountAct',
    Program: 'program', // MAIN, not ACTIVE
    ProgramComment: 'program_cmt',
  });
  assert.strictEqual(mazak.state, 'RUNNING');
  assert.strictEqual(mazak.program, '101010');
});

test('Machine counts increments and counter resets, and ignores UNAVAILABLE', () => {
  const okuma = machineFrom(CURRENT, 'OKUMA'); // count is 0
  const count = (value) => okuma.apply(obs('PartCount', 'Lppartcount', value), true);
  assert.strictEqual(count('3'), 3);
  assert.strictEqual(count('3'), 0);
  assert.strictEqual(count('UNAVAILABLE'), 0);
  assert.strictEqual(count('4'), 1);
  assert.strictEqual(count('1'), 1); // reset to 0, then one more part
  assert.strictEqual(count('0'), 0);
});

test('Machine without a part counter counts a completed program, only once and only live', () => {
  const machine = new Machine('M');
  machine.dataItems = { Execution: 'ex' };
  const run = (value, live = true) => machine.apply(obs('Execution', 'ex', value), live);
  assert.strictEqual(run('PROGRAM_COMPLETED', false), 0);
  assert.strictEqual(run('ACTIVE'), 0);
  assert.strictEqual(run('PROGRAM_COMPLETED'), 1);
  assert.strictEqual(run('PROGRAM_COMPLETED'), 0);
});

test('Machine state: ACTIVE is RUNNING (only in AUTOMATIC with automaticOnly), UNAVAILABLE is UNKNOWN', () => {
  const machine = new Machine('M', { automaticOnly: true });
  machine.dataItems = { Execution: 'ex', ControllerMode: 'mode' };
  assert.strictEqual(machine.state, 'UNKNOWN');
  machine.apply(obs('Execution', 'ex', 'ACTIVE'), true);
  machine.apply(obs('ControllerMode', 'mode', 'MANUAL'), true);
  assert.strictEqual(machine.state, 'STOPPED');
  machine.apply(obs('ControllerMode', 'mode', 'AUTOMATIC'), true);
  assert.strictEqual(machine.state, 'RUNNING');
  machine.apply(obs('Execution', 'ex', 'UNAVAILABLE'), true);
  assert.strictEqual(machine.state, 'UNKNOWN');
});

// A fake agent that serves the captured /current, then the captured /sample, then empty samples
function fakeAgent() {
  const next = parseHeader(SAMPLE).nextSequence;
  const empty = `<MTConnectStreams><Header instanceId="1791887049" nextSequence="${next}" lastSequence="${next - 1}"/><Streams/></MTConnectStreams>`;
  let samples = 0;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/current')) return res.end(CURRENT);
    res.end(samples++ === 0 ? SAMPLE : empty);
  });
  return new Promise((resolve) => server.listen(0, () => resolve(server)));
}

function record(agent) {
  const events = [];
  agent.on('execution', (e) => events.push(`${e.device} ${e.state} ${e.execution}`));
  agent.on('parts', (e) => events.push(`${e.device} +${e.count} ${e.program}`));
  agent.on('connect', () => events.push('connect'));
  agent.on('disconnect', () => events.push('disconnect'));
  return events;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startAgent(t) {
  const server = await fakeAgent();
  const agent = new MTConnectAgent(`http://localhost:${server.address().port}`, { interval: 50 });
  t.after(() => {
    agent.stop();
    server.close();
    server.closeAllConnections();
  });
  return { server, agent };
}

test('MTConnectAgent emits the snapshot, then every change in order, then UNKNOWN when unreachable', async (t) => {
  const { server, agent } = await startAgent(t);
  const events = record(agent);
  agent.start();
  await wait(300);

  assert.deepStrictEqual(events, [
    'Mazak RUNNING ACTIVE',
    'OKUMA RUNNING ACTIVE',
    'connect',
    'OKUMA STOPPED PROGRAM_COMPLETED', // lasted 0.25 s on the real machine
    'OKUMA +1 IMTS-2022-1E-MM.MIN',
    'OKUMA +1 IMTS-2022-4B-MM.MIN',
    'OKUMA RUNNING ACTIVE',
  ]);

  events.length = 0;
  server.close();
  server.closeAllConnections();
  await wait(300);
  assert.deepStrictEqual(events, ['disconnect', 'Mazak UNKNOWN undefined', 'OKUMA UNKNOWN undefined']);
});

test('MTConnectAgent.stop() ends polling right away', async (t) => {
  const { server, agent } = await startAgent(t);
  let requests = 0;
  server.on('request', () => requests++);
  agent.start();
  await wait(200);
  agent.stop();
  const after = requests;
  await wait(200);
  assert.strictEqual(requests, after);
});
