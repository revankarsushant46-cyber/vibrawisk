import { describe, expect, it } from 'vitest';
import { PacketDecoder, parsePacket, type SensorPacket } from './sensor';

const active = 'Peak:221.89\tRMS:124.76\tSmoothRMS:56.71\tIntensity:85.34\tDetection:100';
const idle = 'Peak:3.11\tRMS:0.00\tSmoothRMS:0.00\tIntensity:0.00\tDetection:0';
const both = 'Peak1:221.89\tRMS1:124.76\tSmoothRMS1:56.71\tIntensity1:85.34\tDetection1:100\tPeak2:3.11\tRMS2:0.00\tSmoothRMS2:0.00\tIntensity2:0.00\tDetection2:0';

const parseReading = (line: string, timestamp?: number) => parsePacket(line, timestamp)?.[0] ?? null;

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

describe('dual sensor packets', () => {
  it('assigns independent measurements and a common receipt time to both channels', () => {
    expect(parsePacket(both + '\r', 1234)).toEqual([parseReading(active, 1234), parseReading(idle, 1234)]);
  });

  it('reads V4 classification fields alongside telemetry', () => {
    const packet = parsePacket(both + '\tClass1:2\tRawPeak1:56.25\tLastClass1:1\tClass2:0\tLastClass2:3\tFusion:2\tTime:4821');
    expect(packet?.[0]).toMatchObject({ classification: 2, lastClassification: 1, detected: true });
    expect(packet?.[1]).toMatchObject({ classification: 0, lastClassification: 3, detected: false });
    expect(parsePacket(both + '\tClass1:5')?.[0].classification).toBeUndefined();
  });

  it('rejects a missing or invalid second channel as a single invalid packet', () => {
    expect(parsePacket(both.replace('\tDetection2:0', ''))).toBeNull();
    expect(parsePacket(both.replace('Detection2:0', 'Detection2:1'))).toBeNull();
    expect(parsePacket(both.replace('Peak2:3.11', 'Peak1:3.11'))).toBeNull();
  });
});

describe('PacketDecoder', () => {
  const encoder = new TextEncoder();

  it('handles partial packets, frames batched in one chunk, CRLF, and corrupt lines', () => {
    const decoder = new PacketDecoder();
    const readings: SensorPacket[] = [];
    const push = (text: string) => decoder.push(encoder.encode(text), packet => readings.push(packet));
    push(both.slice(0, 73));
    expect(readings).toHaveLength(0);
    push(both.slice(73) + '\r');
    push(`\nboot noise\n${idle}\n${active.slice(0, 7)}`);
    expect(readings.map(packet => packet.map(reading => reading?.detected))).toEqual([[true, false], [false]]);
    push(`${active.slice(7)}\n`);
    expect(readings.map(packet => packet[0].detected)).toEqual([true, false, true]);
  });

  it('drops long lines through the delimiter and resynchronizes', () => {
    const decoder = new PacketDecoder();
    const readings: SensorPacket[] = [];
    decoder.push(encoder.encode('x'.repeat(1400)), reading => readings.push(reading));
    decoder.push(encoder.encode(`${active}\n${idle}\n`), reading => readings.push(reading));
    expect(readings.map(packet => packet[0].peak)).toEqual([3.11]);
  });
});
