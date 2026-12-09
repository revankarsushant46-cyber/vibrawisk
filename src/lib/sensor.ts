export interface SensorReading {
  timestamp: number;
  peak: number;
  rms: number;
  smoothRMS: number;
  intensity: number;
  detected: boolean;
}

export type Source = 'serial' | 'demo';

export interface Sensor {
  id: string;
  name: string;
  baudRate: number;
}

export const whisker: Sensor = { id: 'whisker-01', name: 'Arduino Uno', baudRate: 115200 };

const packetFormat = /^Peak:([^\s]+)\s+RMS:([^\s]+)\s+SmoothRMS:([^\s]+)\s+Intensity:([^\s]+)\s+Detection:([^\s]+)$/;
const decimal = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

export function parseReading(line: string, timestamp = Date.now()): SensorReading | null {
  const match = packetFormat.exec(line.trim());
  if (!match) return null;

  const fields = match.slice(1);
  if (!fields.every(field => decimal.test(field))) return null;

  const [peak, rms, smoothRMS, intensity, detection] = fields.map(Number);
  if (!Number.isFinite(peak) || !Number.isFinite(rms) || !Number.isFinite(smoothRMS)
    || intensity > 100 || (detection !== 0 && detection !== 100)) return null;

  return { timestamp, peak, rms, smoothRMS, intensity, detected: detection === 100 };
}

const MAX_LINE_LENGTH = 1024;

export class PacketDecoder {
  private readonly decoder = new TextDecoder();
  private remainder = '';
  private skippingLine = false;

  push(chunk: Uint8Array, receive: (reading: SensorReading) => void) {
    const segments = this.decoder.decode(chunk, { stream: true }).split('\n');
    segments.forEach((segment, index) => {
      const complete = index < segments.length - 1;
      if (!this.skippingLine && this.remainder.length + segment.length <= MAX_LINE_LENGTH) {
        this.remainder += segment;
        if (complete) {
          const reading = parseReading(this.remainder);
          if (reading) receive(reading);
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
