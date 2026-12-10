import type { ClassCode } from './classification';
import type { SensorId, SensorPacket } from './sensor';

export type Pattern = 'left-to-right' | 'right-to-left' | 'simultaneous' | 'uncertain';
export type TimingSource = 'arduino' | 'browser' | 'sandbox';

export interface DirectionSettings {
  simultaneousMs: number;
  sequenceMs: number;
  holdMs: number;
}

export const directionDefaults: DirectionSettings = { simultaneousMs: 150, sequenceMs: 1500, holdMs: 2500 };

const classLimits = { 1: [5, 30, 100], 2: [7, 40, 150] } as const;

export function classifyLabPeak(sensor: SensorId, peak: number): ClassCode {
  const [idle, airflow, touch] = classLimits[sensor];
  if (peak <= idle) return 0;
  if (peak <= airflow) return 1;
  return peak <= touch ? 2 : 3;
}

interface Activation {
  sensor: SensorId;
  eventId: number | undefined;
  classification: ClassCode;
  at: number;
  epoch: number;
}

export interface DirectionResult {
  id: number;
  pattern: Pattern;
  first: Activation;
  second: Activation;
  delayMs: number;
  receivedAt: number;
  timing: TimingSource;
}

export class DirectionEngine {
  settings = { ...directionDefaults };
  history: DirectionResult[] = [];
  private previous: [boolean, boolean] | null = null;
  private latest: { time: number; timing: TimingSource; received: number } | null = null;
  private nextId = 1;
  private pending: Activation | null = null;
  private held: DirectionResult | null = null;

  constructor(private readonly sandbox = false) {}

  clearSignal() {
    this.previous = null;
    this.latest = null;
    this.pending = null;
    this.held = null;
  }

  reset() {
    this.clearSignal();
    this.history = [];
  }

  configure(settings: DirectionSettings) {
    this.settings = settings;
    this.pending = null;
    this.held = null;
  }

  observe([left, right]: SensorPacket, received: number, events: readonly [number?, number?] = []) {
    if (!right) {
      this.clearSignal();
      return;
    }
    const timing = this.sandbox ? 'sandbox' : left.deviceTime === undefined ? 'browser' : 'arduino';
    const time = left.deviceTime ?? received;
    if (this.latest && (this.latest.timing !== timing || time < this.latest.time || received - this.latest.received >= 3000)) {
      this.clearSignal();
    }
    this.latest = { time, timing, received };
    const previous = this.previous;
    this.previous = [left.detected, right.detected];
    if (!previous) return;

    const makeActivation = (sensor: SensorId): Activation => {
      const reading = sensor === 1 ? left : right;
      return {
        sensor, eventId: events[sensor - 1], at: time, epoch: left.timestamp,
        classification: reading.classification ?? classifyLabPeak(sensor, reading.peak),
      };
    };
    const leftRise = left.detected && !previous[0];
    const rightRise = right.detected && !previous[1];
    if (leftRise && rightRise) {
      this.complete('simultaneous', makeActivation(1), makeActivation(2), received, timing);
      return;
    }
    if (!leftRise && !rightRise) return;

    const next = makeActivation(leftRise ? 1 : 2);
    const first = this.pending;
    const interval = first ? time - first.at : Infinity;
    if (!first || first.sensor === next.sensor || interval > this.settings.sequenceMs) {
      this.pending = next;
      this.held = null;
      return;
    }
    const pattern: Pattern = interval <= this.settings.simultaneousMs ? 'simultaneous'
      : first.classification !== next.classification || first.classification === 0 ? 'uncertain'
      : first.sensor === 1 ? 'left-to-right' : 'right-to-left';
    this.complete(pattern, first, next, received, timing);
  }

  view(now: number) {
    const clock = this.latest;
    if (!clock || now - clock.received >= 3000) return { pending: null, result: null, timing: null };
    const time = clock.time + Math.max(0, now - clock.received);
    const pending = this.pending && time - this.pending.at <= this.settings.sequenceMs ? this.pending : null;
    const result = this.held && now - this.held.receivedAt < this.settings.holdMs ? this.held : null;
    return { pending, result, timing: clock.timing };
  }

  private complete(pattern: Pattern, first: Activation, second: Activation, receivedAt: number, timing: TimingSource) {
    this.pending = null;
    const result = { id: this.nextId++, pattern, first, second, delayMs: second.at - first.at, receivedAt, timing };
    this.held = result;
    this.history.unshift(result);
    if (this.history.length > 40) this.history.pop();
  }
}
