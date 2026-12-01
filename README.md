# @iotflows/mtconnect

Watch an MTConnect agent for each machine's execution state and the parts it makes. No dependencies.

```bash
npm install @iotflows/mtconnect
```

Requires Node.js 20+.

```js
const { MTConnectAgent } = require('@iotflows/mtconnect');

const agent = new MTConnectAgent('https://demo.mtconnect.org');

agent.on('execution', (e) => console.log(e.device, e.state));          // OKUMA RUNNING
agent.on('parts', (e) => console.log(e.device, e.count, e.program));    // OKUMA 1 IMTS-2022-1E-MM.MIN

agent.start();
// agent.stop();
```

## Events

| Event        | Payload | When |
|--------------|---------|------|
| `execution`  | `{ device, state, execution, mode, timestamp }` | A machine's state changes. On start, one event per machine with its current state. |
| `parts`      | `{ device, count, program, timestamp }` | A machine made `count` parts. `program` is "program - comment". |
| `connect`    | | The agent is reachable (on start, and again after an outage). |
| `disconnect` | `error` | The agent is unreachable. Every machine then gets an `execution` event with `UNKNOWN`. |

`device` is the MTConnect device name. `timestamp` is the agent's time for the change. It's undefined for the initial state, because that may be hours old.

## How it decides

**State**
- `Execution` `ACTIVE` → `RUNNING`.
- `UNAVAILABLE`, or the agent can't be reached → `UNKNOWN`.
- Anything else (`READY`, `INTERRUPTED`, `FEED_HOLD`, …) → `STOPPED`.
- With `automaticOnly: true`, `ACTIVE` only counts as `RUNNING` when `ControllerMode` is `AUTOMATIC`.

**Parts**
- Every increase of `PartCount` is counted. `TARGET`, `REMAINING`, `BAD`, `ABORTED` and `FAILED` counters are ignored.
- If the counter goes down, it was reset, so its new value is counted as new parts.
- After an outage, parts made in the meantime are counted.
- Machines without a `PartCount` count one part each time `Execution` becomes `PROGRAM_COMPLETED`.

It reads `/current` once, then every change through `/sample`, so brief states between polls (like a 0.25 s `PROGRAM_COMPLETED`) aren't missed. Only the five data items it uses are requested.

## Send to IoTFlows

With [`@iotflows/device`](https://www.npmjs.com/package/@iotflows/device):

```js
const { IoTFlowsDevice } = require('@iotflows/device');
const { MTConnectAgent } = require('@iotflows/mtconnect');

const iotflows = new IoTFlowsDevice({ username: 'dev_xxxxxxxx', password: 'xxxxxxxx' });
await iotflows.connect();

const agent = new MTConnectAgent('http://192.168.1.50:5000');
agent.on('execution', (e) => iotflows.asset(e.device).execution(e.state));
agent.on('parts', (e) => iotflows.asset(e.device).count(e.count, e.program ? { part_name: e.program } : {}));
agent.start();
```

This assumes each IoTFlows asset has the same name as its MTConnect device. For a ready-to-run version with a config file, name mapping and logging, see [iotflows-mtconnect-gateway](https://github.com/iotflows/iotflows-mtconnect-gateway).

## Options

```js
new MTConnectAgent(url, {
  interval: 2000,       // poll every 2 s
  automaticOnly: false,
});
```
