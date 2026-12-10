import { MAX_RECORDED_READINGS, type Experiment } from './experiment';
import type { ActiveClass } from './classification';
import { DirectionEngine } from './direction';
import { SpatialEngine } from './spatial';
import { combineReadings, type SensorPacket, type SensorReading, type SensorView, type Source } from './sensor';

const STALE_MS = 3000;
const CALIBRATION_MS = 20_000;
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
  firmwareClass?: ActiveClass;
}

export class SensorChannel {
  latest: SensorReading | null = null;
  maximumPeak: number | null = null;
  eventTotal = 0;
  events: DisturbanceEvent[] = [];
  history: SensorReading[] = [];
  private activeEvent: DisturbanceEvent | null = null;
  private nextEventId = 1;
  private priorDetection: boolean | null = null;

  constructor(readonly id: SensorView) {}

  reset() {
    this.latest = null;
    this.maximumPeak = null;
    this.eventTotal = 0;
    this.events = [];
    this.history = [];
    this.activeEvent = null;
    this.priorDetection = null;
  }

  receive(reading: SensorReading) {
    if (this.latest && reading.timestamp - this.latest.timestamp >= STALE_MS) {
      this.interruptEvent();
    }
    this.latest = reading;
    this.maximumPeak = Math.max(this.maximumPeak ?? 0, reading.peak);
    this.history.push(reading);
    if (this.history.length > HISTORY_LIMIT) this.history.splice(0, 256);
    this.trackDisturbance(reading);
  }

  clearChart() {
    this.history = [];
  }

  interruptEvent() {
    if (this.activeEvent && this.latest) {
      this.activeEvent.end = this.latest.timestamp;
      this.activeEvent.interrupted = true;
    }
    this.activeEvent = null;
    this.priorDetection = null;
  }

  private trackDisturbance(reading: SensorReading) {
    if (!reading.detected) {
      if (this.activeEvent) {
        this.activeEvent.end = reading.timestamp;
        if (reading.lastClassification) this.activeEvent.firmwareClass = reading.lastClassification;
      }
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
    if (this.activeEvent && reading.classification) this.activeEvent.firmwareClass = reading.classification;
    this.priorDetection = reading.detected;
  }
}

export class SensorSession {
  readonly channels = { 1: new SensorChannel(1), 2: new SensorChannel(2) };
  readonly combined = new SensorChannel('combined');
  readonly direction: DirectionEngine;
  readonly spatial = new SpatialEngine();
  source: Source = 'serial';
  status: SignalStatus = 'disconnected';
  start: number | null = null;
  end: number | null = null;
  experiment: Experiment | null = null;
  error = '';

  private secondChannelPresent = false;
  private ticks: number[] = [];

  constructor(sandbox = false) {
    this.direction = new DirectionEngine(sandbox);
  }

  reset(source: Source) {
    this.source = source;
    this.status = 'disconnected';
    this.start = null;
    this.end = null;
    this.error = '';
    this.ticks = [];
    this.secondChannelPresent = false;
    this.channels[1].reset();
    this.channels[2].reset();
    this.combined.reset();
    this.direction.reset();
    this.spatial.reset();
  }

  begin(source: Source, now: number) {
    this.reset(source);
    this.status = source === 'demo' ? 'demo' : 'calibrating';
    this.start = now;
  }

  liveReading(id: SensorView): SensorReading | null {
    if (this.status !== 'receiving' && this.status !== 'demo') return null;
    if (id === 'combined') return this.combined.latest;
    if (id === 2 && !this.secondChannelPresent) return null;
    return this.channels[id].latest;
  }

  receive(packet: SensorPacket, received = packet[0].timestamp) {
    const [first, second] = packet;
    if (this.source === 'serial') this.status = 'receiving';
    this.channels[1].receive(first);
    if (second) this.channels[2].receive(second);
    else if (this.secondChannelPresent) this.channels[2].interruptEvent();
    this.secondChannelPresent = second !== undefined;
    this.combined.receive(combineReadings(packet));
    this.direction.observe(packet, received, [this.channels[1].events[0]?.id, this.channels[2].events[0]?.id]);
    if (this.source === 'serial') this.spatial.observe(packet, received);

    this.ticks.push(first.timestamp);
    this.pruneRate(first.timestamp);
    if (this.ticks.length > HISTORY_LIMIT) this.ticks.splice(0, 256);
    this.recordPacket(packet);
  }

  checkSignal(now: number) {
    const last = this.channels[1].latest?.timestamp ?? this.start ?? now;
    const timeout = this.status === 'calibrating' ? CALIBRATION_MS : STALE_MS;
    if ((this.status === 'receiving' || this.status === 'calibrating') && now - last >= timeout) {
      this.status = 'stale';
      this.channels[1].interruptEvent();
      this.channels[2].interruptEvent();
      this.combined.interruptEvent();
      this.direction.clearSignal();
      this.spatial.reset();
    }
  }

  close(now: number, message = '') {
    this.channels[1].interruptEvent();
    this.channels[2].interruptEvent();
    this.combined.interruptEvent();
    this.direction.clearSignal();
    this.spatial.reset();
    this.stopRecording(now);
    this.status = 'disconnected';
    if (this.start !== null && this.end === null) this.end = now;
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

  startRecording(label: string, now: number) {
    if ((this.status !== 'receiving' && this.status !== 'demo') || !label.trim()
      || (this.experiment && this.experiment.end === null)) return;
    this.experiment = { label: label.trim(), source: this.source, start: now, end: null, readings: [], full: false };
  }

  stopRecording(now: number) {
    if (this.experiment && this.experiment.end === null) this.experiment.end = now;
  }

  private recordPacket([first, second]: SensorPacket) {
    const experiment = this.experiment;
    if (!experiment || experiment.end !== null) return;
    const fits = experiment.readings.length + (second ? 2 : 1) <= MAX_RECORDED_READINGS;
    if (fits) {
      experiment.readings.push({ ...first, sensor: 1 });
      if (second) experiment.readings.push({ ...second, sensor: 2 });
    }
    if (!fits || experiment.readings.length === MAX_RECORDED_READINGS) {
      experiment.full = true;
      this.stopRecording(first.timestamp);
    }
  }

  private pruneRate(now: number) {
    while (this.ticks.length && this.ticks[0] < now - RATE_WINDOW_MS) this.ticks.shift();
  }
}
