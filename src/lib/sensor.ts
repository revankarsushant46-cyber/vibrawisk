import { parseClass, type ClassCode } from './classification';

export interface SensorReading {
  timestamp: number;
  deviceTime?: number;
  rawRms?: number;
  peak: number;
  rms: number;
  smoothRMS: number;
  intensity: number;
  detected: boolean;
  classification?: ClassCode;
  lastClassification?: ClassCode;
}

export type Source = 'serial' | 'demo';
export type SensorId = 1 | 2;
export type SensorView = 'combined' | SensorId;
export type SensorPacket = readonly [SensorReading, SensorReading?];

export const whisker = { name: 'Arduino Uno', baudRate: 115200 };
export const sensors = [
  { id: 1, pin: 'A0' },
  { id: 2, pin: 'A1' },
] as const;

export function combineReadings([first, second]: SensorPacket): SensorReading {
  if (!second) return first;

  return {
    timestamp: first.timestamp,
    peak: first.peak / 2 + second.peak / 2,
    rms: first.rms / 2 + second.rms / 2,
    smoothRMS: first.smoothRMS / 2 + second.smoothRMS / 2,
    intensity: first.intensity / 2 + second.intensity / 2,
    detected: first.detected || second.detected,
  };
}

const decimal = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
const metrics = ['Peak', 'RMS', 'SmoothRMS', 'Intensity', 'Detection'];

function channelPattern(suffix: '' | '1' | '2') {
  return metrics.map(metric => metric + suffix + ':([^\\s]+)').join('\\s+');
}

const singleFormat = new RegExp('^' + channelPattern('') + '$');
const dualFormat = new RegExp('^' + channelPattern('1') + '\\s+' + channelPattern('2') + '(?=\\s|$)');

function parseFields(fields: string[], timestamp: number): SensorReading | null {
  if (!fields.every(field => decimal.test(field))) return null;

  const [peak, rms, smoothRMS, intensity, detection] = fields.map(Number);
  if (!Number.isFinite(peak) || !Number.isFinite(rms) || !Number.isFinite(smoothRMS)
    || intensity > 100 || (detection !== 0 && detection !== 100)) return null;

  return { timestamp, peak, rms, smoothRMS, intensity, detected: detection === 100 };
}

export function parsePacket(line: string, timestamp = Date.now()): SensorPacket | null {
  const text = line.trim();
  const dual = dualFormat.exec(text);
  if (dual) {
    const first = parseFields(dual.slice(1, 6), timestamp);
    const second = parseFields(dual.slice(6), timestamp);
    if (!first || !second) return null;
    const tail = text.slice(dual[0].length).trim();
    if (!tail) return [first, second];

    const seen = new Set(metrics.flatMap(metric => [metric, metric + '1', metric + '2']));
    for (const field of tail.split(/\s+/)) {
      const match = /^([A-Za-z]\w*):([^:\s]+)$/.exec(field);
      if (!match || seen.has(match[1])) return null;
      const [, key, value] = match;
      seen.add(key);
      if (key === 'Time' && /^\d+$/.test(value) && Number(value) <= 0xffff_ffff) {
        first.deviceTime = Number(value);
      }
      if ((key === 'RawRMS1' || key === 'RawRMS2') && decimal.test(value) && Number.isFinite(Number(value))) {
        (key === 'RawRMS1' ? first : second).rawRms = Number(value);
      }
      if (key === 'Class1' || key === 'Class2' || key === 'LastClass1' || key === 'LastClass2') {
        const code = parseClass(value);
        if (code === undefined) continue;
        const reading = key.endsWith('1') ? first : second;
        if (key.startsWith('Last')) reading.lastClassification = code;
        else reading.classification = code;
      }
    }
    return [first, second];
  }

  const single = singleFormat.exec(text);
  const first = single && parseFields(single.slice(1), timestamp);
  return first ? [first] : null;
}

const MAX_LINE_LENGTH = 1024;

export class PacketDecoder {
  private readonly decoder = new TextDecoder();
  private remainder = '';
  private skippingLine = false;

  push(chunk: Uint8Array, receive: (packet: SensorPacket) => void) {
    const segments = this.decoder.decode(chunk, { stream: true }).split('\n');
    segments.forEach((segment, index) => {
      const complete = index < segments.length - 1;
      if (!this.skippingLine && this.remainder.length + segment.length <= MAX_LINE_LENGTH) {
        this.remainder += segment;
        if (complete) {
          const packet = parsePacket(this.remainder);
          if (packet) receive(packet);
        }
      } else {
        this.remainder = '';
        this.skippingLine = true;
      }
      if (complete) {
        this.remainder = '';
        this.skippingLine = false;
      }
    });
  }
}
