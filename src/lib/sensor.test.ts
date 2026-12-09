import { describe, expect, it } from 'vitest';
import { PacketDecoder, parseReading, type SensorReading } from './sensor';

const active = 'Peak:221.89\tRMS:124.76\tSmoothRMS:56.71\tIntensity:85.34\tDetection:100';
const idle = 'Peak:3.11\tRMS:0.00\tSmoothRMS:0.00\tIntensity:0.00\tDetection:0';

describe('parseReading', () => {
  it('parses the firmware fields and preserves the supplied receipt time', () => {
    expect(parseReading(`${active}\r`, 1234)).toEqual({
      timestamp: 1234, peak: 221.89, rms: 124.76, smoothRMS: 56.71, intensity: 85.34, detected: true,
    });
  });

  it('retains zero values and supports both tabs and spaces', () => {
    expect(parseReading(idle.replaceAll('\t', ' '), 0)).toEqual({
      timestamp: 0, peak: 3.11, rms: 0, smoothRMS: 0, intensity: 0, detected: false,
    });
  });

  it.each([
    '', 'Arduino booting…', active.replace('RMS:124.76\t', ''), `${active} Peak:3`,
    active.replace('Peak:221.89', 'Peak:'), active.replace('Peak:221.89', 'Peak:-1'),
    active.replace('Peak:221.89', 'Peak:NaN'), active.replace('Peak:221.89', 'Peak:0xaa'),
    active.replace('Peak:221.89', 'Peak:12.3:4'), active.replace('RMS:124.76', 'RMS:Infinity'),
    active.replace('85.34', '100.01'),
    active.replace('Detection:100', 'Detection:1'), active.replace('Detection:100', 'Detection:-100'),
  ])('rejects malformed or out-of-range packets (%s)', packet => {
    expect(parseReading(packet)).toBeNull();
  });
});

describe('PacketDecoder', () => {
  const encoder = new TextEncoder();

  it('handles partial packets, frames batched in one chunk, CRLF, and corrupt lines', () => {
    const decoder = new PacketDecoder();
    const readings: SensorReading[] = [];
    const push = (text: string) => decoder.push(encoder.encode(text), reading => readings.push(reading));
    push(active.slice(0, 22));
    expect(readings).toHaveLength(0);
    push(active.slice(22) + '\r');
    push(`\nboot noise\n${idle}\n${active.slice(0, 7)}`);
    expect(readings.map(reading => reading.detected)).toEqual([true, false]);
    push(`${active.slice(7)}\n`);
    expect(readings.map(reading => reading.detected)).toEqual([true, false, true]);
  });

  it('drops long lines through the delimiter and resynchronizes', () => {
    const decoder = new PacketDecoder();
    const readings: SensorReading[] = [];
    decoder.push(encoder.encode('x'.repeat(1400)), reading => readings.push(reading));
    decoder.push(encoder.encode(`${active}\n${idle}\n`), reading => readings.push(reading));
    expect(readings.map(reading => reading.peak)).toEqual([3.11]);
  });
});
