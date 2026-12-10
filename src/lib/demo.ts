import type { SensorPacket, SensorReading } from './sensor';

export const DEMO_INTERVAL = 118;

const bursts = [
  { center: 4.6, width: 1.25, height: 138 },
  { center: 9.5, width: 2.0, height: 268 },
  { center: 16.1, width: 2.2, height: 374 },
  { center: 21.8, width: 1.8, height: 214 },
  { center: 29.4, width: 2.1, height: 296 },
  { center: 34.9, width: 2.4, height: 160 },
];

function demoReading(timestamp: number, elapsed: number, strength: number): SensorReading {
  const phase = (elapsed / 1000) % 38;
  const envelope = bursts.reduce((sum, { center, width, height }) => {
    const distance = (phase - center) / width;
    return sum + height * Math.exp(-4 * distance * distance);
  }, 0) * strength;
  const peak = 8 + 4 * (1 + Math.sin(phase * 4)) + envelope * (0.74 + 0.24 * Math.sin(phase * 28) ** 2);
  const rms = 2 + peak * (0.41 + 0.13 * Math.sin(phase * 12) ** 2);
  const smoothRMS = 3 + 0.29 * envelope;
  const intensity = Math.min(100, envelope / 3.5);
  return { timestamp, peak, rms, smoothRMS, intensity, detected: intensity >= 14 };
}

export function demoPacket(timestamp: number, elapsed: number): SensorPacket {
  return [demoReading(timestamp, elapsed, 1), demoReading(timestamp, elapsed + 9_300, 0.68)];
}
