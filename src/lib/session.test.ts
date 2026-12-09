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
    session.begin('serial', 0);
    session.receive(sample(100, true));
    expect(session.eventTotal).toBe(0);
    expect(session.events[0].partial).toBe(true);
    session.receive(sample(200, false));
    session.receive(sample(300, true, 100));
    session.receive(sample(400, true, 150));
    session.receive(sample(500, false));
    expect(session.eventTotal).toBe(1);
    expect(session.events[0]).toMatchObject({ start: 300, end: 500, maximumPeak: 150, rmsAtPeak: 75 });
  });

  it('closes an interrupted event on stale data and recovers on the next packet', () => {
    const session = new SensorSession();
    session.begin('serial', 0);
    session.receive(sample(50, false));
    session.receive(sample(150, true));
    session.checkSignal(3151);
    expect(session.status).toBe('stale');
    expect(session.events[0]).toMatchObject({ end: 150, interrupted: true });
    session.receive(sample(3300, true));
    expect(session.status).toBe('receiving');
    expect(session.eventTotal).toBe(1);
  });

  it('keeps recordings when clearing the chart and labels simulated CSV packets', () => {
    const session = new SensorSession();
    session.begin('demo', 0);
    session.startRecording('Gentle "touch", left', 110);
    session.receive(sample(120, true));
    session.clearChart();
    session.receive(sample(220, false));
    session.close(300);
    expect(session.history).toHaveLength(1);
    expect(session.experiment?.end).toBe(300);
    expect(session.experiment?.readings).toHaveLength(2);
    expect(experimentCsv(session.experiment!)).toContain('1970-01-01T00:00:00.120Z,10,demo,"Gentle ""touch"", left",5,2.5,1.25,40,100');
  });
});
