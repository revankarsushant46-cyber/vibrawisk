import { describe, expect, it } from 'vitest';
import { experimentCsv } from './experiment';
import { SensorSession } from './session';
import type { SensorReading } from './sensor';

function sample(timestamp: number, detected: boolean, peak = 5): SensorReading {
  return { timestamp, peak, rms: peak / 2, smoothRMS: peak / 4, intensity: detected ? 40 : 0, detected };
}

describe('SensorSession', () => {
  it('counts only observed rising edges and associates RMS with each event’s peak', () => {
    const session = new SensorSession();
    const channel = session.channels[1];
    session.begin('serial', 0);
    session.receive([sample(100, true)]);
    expect(channel.eventTotal).toBe(0);
    expect(channel.events[0].partial).toBe(true);
    session.receive([sample(200, false)]);
    session.receive([sample(300, true, 100)]);
    session.receive([sample(400, true, 150)]);
    session.receive([sample(500, false)]);
    expect(channel.eventTotal).toBe(1);
    expect(channel.events[0]).toMatchObject({ start: 300, end: 500, maximumPeak: 150, rmsAtPeak: 75 });
  });

  it('closes an interrupted event on stale data and recovers on the next packet', () => {
    const session = new SensorSession();
    session.begin('serial', 0);
    session.receive([sample(50, false), sample(50, false)]);
    session.receive([sample(150, true), sample(150, true)]);
    session.checkSignal(3151);
    expect(session.status).toBe('stale');
    expect(session.channels[1].events[0]).toMatchObject({ end: 150, interrupted: true });
    expect(session.channels[2].events[0]).toMatchObject({ end: 150, interrupted: true });
    session.receive([sample(3300, true)]);
    expect(session.status).toBe('receiving');
    expect(session.channels[1].eventTotal).toBe(1);
    expect(session.liveReading(2)).toBeNull();
  });

  it('keeps recordings when clearing the chart and labels simulated CSV packets', () => {
    const session = new SensorSession();
    session.begin('demo', 0);
    session.startRecording('Gentle "touch", left', 110);
    session.receive([sample(120, true), sample(120, false, 10)]);
    session.channels[1].clearChart();
    session.receive([sample(220, false), sample(220, true, 24)]);
    session.close(300);
    expect(session.channels[1].history).toHaveLength(1);
    expect(session.channels[2].history).toHaveLength(2);
    expect(session.experiment?.end).toBe(300);
    expect(session.experiment?.readings.map(reading => reading.sensor)).toEqual([1, 2, 1, 2]);
    const csv = experimentCsv(session.experiment!);
    expect(csv).toContain('1970-01-01T00:00:00.120Z,10,demo,"Gentle ""touch"", left",5,2.5,1.25,40,100,1');
    expect(csv).toContain('1970-01-01T00:00:00.120Z,10,demo,"Gentle ""touch"", left",10,5,2.5,0,0,2');
  });

  it('tracks staggered disturbances independently and counts one packet per serial line', () => {
    const session = new SensorSession();
    session.begin('serial', 0);
    session.receive([sample(100, false), sample(100, false)]);
    session.receive([sample(200, true, 30), sample(200, false)]);
    session.receive([sample(300, true, 40), sample(300, true, 60)]);
    session.receive([sample(400, false), sample(400, true, 80)]);
    session.receive([sample(500, true, 35), sample(500, false)]);
    session.receive([sample(600, false), sample(600, false)]);
    expect(session.channels[1]).toMatchObject({ eventTotal: 2, maximumPeak: 40 });
    expect(session.channels[2]).toMatchObject({ eventTotal: 1, maximumPeak: 80 });
    expect(session.channels[2].events[0]).toMatchObject({ start: 300, end: 500, rmsAtPeak: 40 });
    expect(session.rate(600)).toBe(10);
  });

  it('averages each metric and keeps an overlapping disturbance active until both channels are idle', () => {
    const session = new SensorSession();
    session.begin('serial', 0);
    session.receive([sample(100, false), sample(100, false)]);
    session.receive([sample(200, true, 80), sample(200, false, 20)]);
    expect(session.liveReading('combined')).toEqual({
      timestamp: 200, peak: 50, rms: 25, smoothRMS: 12.5, intensity: 20, detected: true,
    });
    session.receive([sample(300, true), sample(300, true)]);
    session.receive([sample(400, false), sample(400, true)]);
    expect(session.liveReading('combined')?.detected).toBe(true);
    session.receive([sample(500, false), sample(500, false)]);
    expect(session.combined.eventTotal).toBe(1);
    expect(session.combined.events[0]).toMatchObject({ start: 200, end: 500, maximumPeak: 50 });
  });

  it('uses the available reading in single-sensor firmware and hides stale live means', () => {
    const session = new SensorSession();
    session.begin('serial', 0);
    const reading = sample(100, false, 22);
    session.receive([reading]);
    expect(session.liveReading('combined')).toEqual(reading);
    expect(session.liveReading(2)).toBeNull();
    session.checkSignal(3100);
    expect(session.liveReading('combined')).toBeNull();
  });
});
