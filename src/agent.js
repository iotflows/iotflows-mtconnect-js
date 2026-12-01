'use strict';

const { EventEmitter } = require('events');
const { setTimeout: sleep } = require('timers/promises');
const { PATH, parseHeader, parseObservations } = require('./xml');
const { Machine } = require('./machine');

const REQUEST_TIMEOUT_MS = 10000;

/**
 * Watches an MTConnect agent and emits:
 *   'execution'  { device, state, execution, mode, timestamp }  state is RUNNING | STOPPED | UNKNOWN
 *   'parts'      { device, count, program, timestamp }          parts made since the last event
 *   'connect'                                                    agent reachable (again)
 *   'disconnect' (error)                                         agent unreachable; every machine goes UNKNOWN
 *
 * It reads /current once, then every change through /sample, so short states between polls aren't missed.
 */
class MTConnectAgent extends EventEmitter {
  constructor(url, { interval = 2000, automaticOnly = false } = {}) {
    super();
    if (!url) throw new Error('MTConnectAgent needs the agent URL, e.g. http://192.168.1.50:5000');
    this.url = url.replace(/\/$/, '');
    this.interval = interval;
    this.automaticOnly = automaticOnly;
    this.machines = new Map(); // MTConnect device name -> Machine
    this.connected = false;
    this._emitted = new Map(); // device name -> last emitted state
    this._next = null; // where to continue reading: { instanceId, nextSequence }
    this._stopper = null;
  }

  /** Start polling. */
  start() {
    if (this._stopper) return;
    this._stopper = new AbortController();
    this._loop(this._stopper.signal);
  }

  /** Stop polling, including any request in progress. */
  stop() {
    this._stopper?.abort();
    this._stopper = null;
  }

  async _loop(signal) {
    let down = false;
    while (!signal.aborted) {
      try {
        await this._poll(signal);
        if (!this.connected) {
          this.connected = true;
          down = false;
          this.emit('connect');
        }
      } catch (err) {
        if (signal.aborted) break;
        this._next = null;
        this.connected = false;
        if (!down) this.emit('disconnect', err);
        down = true;
        for (const machine of this.machines.values()) {
          machine.execution = undefined; // nothing is known while the agent is unreachable
          this._emitState(machine);
        }
      }
      await sleep(this.interval, undefined, { signal }).catch(() => {});
    }
  }

  /** Read everything new since the last poll. */
  async _poll(signal) {
    while (!signal.aborted) {
      if (!this._next) return this._readCurrent(signal);

      const xml = await this._fetch('sample', { from: this._next.nextSequence, count: 1000 }, signal);
      const header = parseHeader(xml);
      if (!header || header.instanceId !== this._next.instanceId) {
        // Agent restarted, or we fell behind its buffer: start over
        this._next = null;
        continue;
      }
      this._apply(parseObservations(xml), true);
      this._next = header;
      if (header.nextSequence > header.lastSequence) return; // caught up
    }
  }

  async _readCurrent(signal) {
    const xml = await this._fetch('current', {}, signal);
    const header = parseHeader(xml);
    if (!header) throw new Error('Unexpected response from /current');

    const observations = parseObservations(xml);
    for (const name of new Set(observations.map((o) => o.device))) {
      const machine = this.machines.get(name) || new Machine(name, { automaticOnly: this.automaticOnly });
      machine.selectDataItems(observations);
      if (machine.dataItems.Execution) this.machines.set(name, machine); // skips e.g. the "Agent" device
    }
    // Part counts already on the machine are the baseline; after an outage, parts made meanwhile are counted
    this._apply(observations, false);
    this._next = header;
  }

  _apply(observations, live) {
    for (const o of observations) {
      const machine = this.machines.get(o.device);
      if (!machine) continue;
      const parts = machine.apply(o, live);
      if (parts > 0) {
        this.emit('parts', { device: machine.name, count: parts, program: machine.program, timestamp: o.timestamp });
      }
      // Live changes are emitted as they happen; a snapshot only once it's fully applied
      if (live) this._emitState(machine, o.timestamp);
    }
    if (!live) for (const machine of this.machines.values()) this._emitState(machine);
  }

  _emitState(machine, timestamp) {
    const { state } = machine;
    if (this._emitted.get(machine.name) === state) return;
    this._emitted.set(machine.name, state);
    this.emit('execution', { device: machine.name, state, execution: machine.execution, mode: machine.mode, timestamp });
  }

  async _fetch(request, params, signal) {
    const query = new URLSearchParams({ path: PATH, ...params });
    const response = await fetch(`${this.url}/${request}?${query}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    });
    const xml = await response.text();
    // An MTConnectError (e.g. OUT_OF_RANGE) has no nextSequence; callers handle it through parseHeader()
    if (!response.ok && !xml.includes('<MTConnectError')) throw new Error(`HTTP ${response.status}`);
    return xml;
  }
}

module.exports = { MTConnectAgent };
