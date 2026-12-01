'use strict';

// Tracks one MTConnect device: its execution state and the parts it makes.

const IGNORED_SUBTYPES = {
  PartCount: ['TARGET', 'REMAINING', 'BAD', 'ABORTED', 'FAILED'],
  Program: ['ACTIVE', 'SCHEDULE'], // prefer MAIN / no subType
  ProgramComment: ['ACTIVE'],
};

class Machine {
  constructor(name, { automaticOnly = false } = {}) {
    this.name = name;
    this.automaticOnly = automaticOnly;
    this.dataItems = {}; // type -> the dataItemId we follow
    this.execution = undefined; // raw MTConnect value, e.g. ACTIVE, READY
    this.mode = undefined;
    this.partCount = undefined;
    this.programName = undefined;
    this.programComment = undefined;
  }

  /** Follow the first data item of each type in a /current snapshot, skipping unwanted subTypes. */
  selectDataItems(observations) {
    this.dataItems = {};
    for (const o of observations) {
      if (o.device !== this.name || this.dataItems[o.type]) continue;
      if (!(IGNORED_SUBTYPES[o.type] || []).includes(o.subType)) this.dataItems[o.type] = o.dataItemId;
    }
  }

  /** RUNNING, STOPPED or UNKNOWN. */
  get state() {
    if (this.execution === undefined || this.execution === 'UNAVAILABLE') return 'UNKNOWN';
    const running = this.execution === 'ACTIVE' && (!this.automaticOnly || this.mode === 'AUTOMATIC');
    return running ? 'RUNNING' : 'STOPPED';
  }

  /** "program - comment", or undefined if neither is known. */
  get program() {
    return [this.programName, this.programComment].filter(Boolean).join(' - ') || undefined;
  }

  /**
   * Apply one observation and return how many parts it completed.
   * `live` is false for /current snapshots, where a PROGRAM_COMPLETED may be old news.
   */
  apply(o, live) {
    if (this.dataItems[o.type] !== o.dataItemId) return 0;

    switch (o.type) {
      case 'Program':
        this.programName = o.value;
        return 0;
      case 'ProgramComment':
        this.programComment = o.value;
        return 0;
      case 'ControllerMode':
        this.mode = o.value;
        return 0;
      case 'Execution': {
        // No part counter: a completed program counts as one part
        const completed = live && !this.dataItems.PartCount && o.value === 'PROGRAM_COMPLETED' && this.execution !== 'PROGRAM_COMPLETED';
        this.execution = o.value;
        return completed ? 1 : 0;
      }
      case 'PartCount': {
        const count = Number(o.value);
        if (o.value === '' || !Number.isInteger(count)) return 0; // UNAVAILABLE
        const previous = this.partCount;
        this.partCount = count;
        if (previous === undefined || count === previous) return 0;
        // Counter went down: it was reset, so everything since the reset is new
        return count > previous ? count - previous : count;
      }
    }
    return 0;
  }
}

module.exports = { Machine };
