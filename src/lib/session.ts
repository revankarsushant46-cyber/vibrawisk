import { MAX_RECORDED_READINGS, type Experiment } from './experiment';
import type { SensorReading, Source } from './sensor';

const STALE_MS = 3000;
const HISTORY_LIMIT = 2400;
const EVENT_LIMIT = 120;
const RATE_WINDOW_MS = 4000;

export type SignalStatus = 'disconnected' | 'connecting' | 'calibrating' | 'receiving' | 'stale' | 'disconnecting' | 'demo';

export interface DisturbanceEvent {
  id: number;
  start: number;
  end: number | null;
  maximumPeak: number;
  rmsAtPeak: number;
  partial: boolean;
  interrupted: boolean;
}

export class SensorSession {
  source: Source = 'serial';
  status: SignalStatus = 'disconnected';
  start: number | null = null;
  end: number | null = null;
  latest: SensorReading | null = null;
  maximumPeak: number | null = null;
  eventTotal = 0;
  events: DisturbanceEvent[] = [];
  history: SensorReading[] = [];
  experiment: Experiment | null = null;
  error = '';

  private ticks: number[] = [];
  private activeEvent: DisturbanceEvent | null = null;
  private nextEventId = 1;
  private priorDetection: boolean | null = null;

  reset(source: Source) {
    this.source = source;
    this.status = 'disconnected';
    this.start = null;
    this.end = null;
    this.latest = null;
    this.maximumPeak = null;
    this.eventTotal = 0;
    this.events = [];
    this.history = [];
    this.error = '';
    this.ticks = [];
    this.activeEvent = null;
    this.priorDetection = null;
  }

  begin(source: Source, now: number) {
    this.reset(source);
    this.status = source === 'demo' ? 'demo' : 'calibrating';
    this.start = now;
  }

  receive(reading: SensorReading) {
    if (this.status === 'stale' || (this.latest && reading.timestamp - this.latest.timestamp >= STALE_MS)) {
      this.interruptEvent();
    }
    if (this.source === 'serial') this.status = 'receiving';
    this.latest = reading;
    this.maximumPeak = Math.max(this.maximumPeak ?? 0, reading.peak);
    this.history.push(reading);
    if (this.history.length > HISTORY_LIMIT) this.history.splice(0, 256);
    this.ticks.push(reading.timestamp);
    this.pruneRate(reading.timestamp);
    if (this.ticks.length > HISTORY_LIMIT) this.ticks.splice(0, 256);
    this.trackDisturbance(reading);

    const experiment = this.experiment;
    if (experiment && experiment.end === null) {
      experiment.readings.push(reading);
      if (experiment.readings.length >= MAX_RECORDED_READINGS) {
        experiment.full = true;
        this.stopRecording(reading.timestamp);
      }
    }
  }

  checkSignal(now: number) {
    if ((this.status === 'receiving' || this.status === 'calibrating')
      && now - (this.latest?.timestamp ?? this.start ?? now) >= STALE_MS) {
      this.status = 'stale';
      this.interruptEvent();
    }
  }

  close(now: number, message = '') {
    this.interruptEvent();
    this.stopRecording(now);
    this.status = 'disconnected';
    if (this.start !== null) this.end = now;
    this.error = message;
  }

  rate(now: number): number | null {
    if (this.status !== 'receiving' && this.status !== 'demo') return null;
    this.pruneRate(now);
    const first = this.ticks[0];
    const latest = this.ticks.at(-1);
    if (first === undefined || latest === undefined || latest - first < 450) return null;
    return (this.ticks.length - 1) * 1000 / (latest - first);
  }

  clearChart() {
    this.history = [];
  }

  startRecording(label: string, now: number) {
    if ((this.status !== 'receiving' && this.status !== 'demo') || !label.trim()
      || (this.experiment && this.experiment.end === null)) return;
    this.experiment = { label: label.trim(), source: this.source, start: now, end: null, readings: [], full: false };
  }

  stopRecording(now: number) {
    if (this.experiment && this.experiment.end === null) this.experiment.end = now;
  }

  private pruneRate(now: number) {
    while (this.ticks.length && this.ticks[0] < now - RATE_WINDOW_MS) this.ticks.shift();
  }

  private interruptEvent() {
    if (this.activeEvent && this.latest) {
      this.activeEvent.end = this.latest.timestamp;
      this.activeEvent.interrupted = true;
    }
    this.activeEvent = null;
    this.priorDetection = null;
  }

  private trackDisturbance(reading: SensorReading) {
    if (!reading.detected) {
      if (this.activeEvent) this.activeEvent.end = reading.timestamp;
      this.activeEvent = null;
    } else if (!this.activeEvent) {
      if (this.priorDetection === false) this.eventTotal++;
      this.activeEvent = {
        id: this.nextEventId++, start: reading.timestamp, end: null,
        maximumPeak: reading.peak, rmsAtPeak: reading.rms,
        partial: this.priorDetection === null, interrupted: false,
      };
      this.events.unshift(this.activeEvent);
      if (this.events.length > EVENT_LIMIT) this.events.pop();
    } else if (reading.peak > this.activeEvent.maximumPeak) {
      this.activeEvent.maximumPeak = reading.peak;
      this.activeEvent.rmsAtPeak = reading.rms;
    }
    this.priorDetection = reading.detected;
  }
}
