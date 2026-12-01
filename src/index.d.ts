import { EventEmitter } from 'events';

export type MachineState = 'RUNNING' | 'STOPPED' | 'UNKNOWN';

export interface MTConnectAgentOptions {
  /** How often to poll the agent, in ms. Defaults to 2000. */
  interval?: number;
  /** Count as RUNNING only when ControllerMode is AUTOMATIC. Defaults to false. */
  automaticOnly?: boolean;
}

export interface ExecutionEvent {
  /** MTConnect device name, e.g. "OKUMA". */
  device: string;
  state: MachineState;
  /** Raw MTConnect Execution value, e.g. "ACTIVE", "READY". Undefined while the agent is unreachable. */
  execution?: string;
  /** Raw ControllerMode value, e.g. "AUTOMATIC". */
  mode?: string;
  /** Agent timestamp of the change. Undefined for the initial snapshot and when the agent is unreachable. */
  timestamp?: string;
}

export interface PartsEvent {
  device: string;
  /** Parts made since the last event. */
  count: number;
  /** "program - comment", or undefined if neither is known. */
  program?: string;
  timestamp?: string;
}

export declare class MTConnectAgent extends EventEmitter {
  constructor(url: string, options?: MTConnectAgentOptions);
  readonly url: string;
  /** Whether the last poll succeeded. */
  readonly connected: boolean;
  start(): void;
  stop(): void;

  on(event: 'execution', listener: (e: ExecutionEvent) => void): this;
  on(event: 'parts', listener: (e: PartsEvent) => void): this;
  on(event: 'connect', listener: () => void): this;
  on(event: 'disconnect', listener: (err: Error) => void): this;
}
