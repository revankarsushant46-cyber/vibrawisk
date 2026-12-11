import { describe, expect, it } from 'vitest';
import { sandboxPacket } from './labScenarios';
import { parsePacket } from './sensor';
import { SensorSession } from './session';
import { measureSpatial, noiseCorrect, referenceFor, SpatialEngine, spatialTrialResults, validateRegions, type Pair, type SpatialProfile } from './spatial';

function profile(): SpatialProfile {
  return {
    format: 'standard', noise: { rms: [0, 0], variability: [0, 0] },
    sensitivity: [[[9, 0], [10, 0], [18, 0]], [[0, 22], [0, 18], [0, 20]]],
    trials: { left: [], center: [], right: [] },
  };
}

function samples(engine: SpatialEngine, rms: Pair, start = 0, end = 1000, touch = false) {
  for (let at = start; at <= end; at += 100) {
    const [left, right] = sandboxPacket(at);
    engine.observe([{ ...left, rms: rms[0], classification: touch ? 2 : undefined }, { ...right!, rms: rms[1] }], at);
  }
}

describe('differential RMS sensing', () => {
  it('subtracts noise in energy and independently normalizes sensor gains', () => {
    expect(noiseCorrect([5, 13], [3, 5])).toEqual([4, 12]);
    const reference = referenceFor(profile());
    expect(reference).toEqual([10, 20]);
    const balanced = measureSpatial([10.9, 20.4], [0, 0], reference!, [1, 1]);
    expect(balanced).toMatchObject({ state: 'balanced', region: null });
    expect(balanced.index).toBeCloseTo(0, 10);
  });

  it('weights both sides for dominance after checking the signals are usable', () => {
    const result = measureSpatial([16, 23], [0, 0], [10, 10], [1, 1]);
    expect(result.corrected).toEqual([16, 23]);
    expect(result.response[0]).toBeCloseTo(1.632);
    expect(result.response[1]).toBeCloseTo(2.507);
    expect(result.state).toBe('right');
    expect(measureSpatial([10, 0.9], [0, 0], [10, 10], [1, 1]).state).toBe('weak');
  });

  it('computes opposing DSI signs and withholds estimates for idle and single signals', () => {
    const calculate = (rms: Pair) => measureSpatial(rms, [2, 2], [10, 10], [1, 1]);
    expect(calculate([24, 10]).index).toBeLessThan(0);
    expect(calculate([10, 24]).index).toBeGreaterThan(0);
    expect(calculate([2, 2])).toMatchObject({ state: 'idle', index: null });
    expect(calculate([2, 18])).toMatchObject({ state: 'weak', index: null });
  });

  it('waits for calibration, a controlled trial, and consistent rolling measurements', () => {
    const engine = new SpatialEngine();
    samples(engine, [24, 20], 0, 200);
    expect(engine.view(200, null, 0).state).toBe('calibration');
    expect(engine.view(200, profile(), 0).stable).toBe(false);
    samples(engine, [24, 20], 300);
    expect(engine.view(1000, profile(), null).state).toBe('waiting');
    expect(engine.view(1000, profile(), 0)).toMatchObject({ state: 'left', stable: true, region: null });
    expect(engine.view(1400, profile(), 0).state).toBe('waiting');
  });

  it('rejects identifiable contact and clears averaging when a stream resumes after a gap', () => {
    const engine = new SpatialEngine();
    samples(engine, [20, 20], 0, 1000, true);
    expect(engine.view(1000, profile(), 0)).toMatchObject({ state: 'uncertain', index: null });
    samples(engine, [24, 20], 1700, 1800);
    expect(engine.capture(0, 1800)).toBeNull();
    expect(engine.view(1800, profile(), 0).stable).toBe(false);
  });

  it('uses both optional raw channels, and preserves the existing standard readings', () => {
    const base = 'Peak1:24 RMS1:5 SmoothRMS1:4 Intensity1:9 Detection1:0 Peak2:24 RMS2:5 SmoothRMS2:4 Intensity2:9 Detection2:0';
    const engine = new SpatialEngine();
    const packet = parsePacket(base + ' RawRMS1:12 RawRMS2:7 Time:200')!;
    expect(packet[0]).toMatchObject({ rms: 5, rawRms: 12 });
    engine.observe(packet, 200);
    expect(engine.latest?.rms).toEqual([12, 7]);
    expect(engine.format).toBe('raw');
    engine.observe(parsePacket(base + ' RawRMS1:8 Time:300')!, 300);
    expect(engine.latest?.rms).toEqual([5, 5]);
    expect(engine.format).toBe('standard');
  });

  it('withholds calibrated regions for overlapping ranges or failed holdout trials', () => {
    const trials = (index: number) => Array.from({ length: 10 }, (_, i) => ({ index, measuredAt: i, rms: [12, 12] as const }));
    const data = { left: trials(-0.55), center: trials(0), right: trials(0.55) };
    expect(validateRegions(data)).toMatchObject({ status: 'validated', total: 12, matched: 12 });
    expect(validateRegions({ ...data, center: trials(-0.55) }).status).toBe('overlap');
    const wrong = { ...data, center: data.center.map((trial, i) => i === 9 ? { ...trial, index: 0.55 } : trial) };
    expect(validateRegions(wrong).status).toBe('overlap');
  });

  it('recalculates old trial indexes from stored RMS with the current weight', () => {
    const saved = profile();
    const oldTrial = { index: 0, measuredAt: 1, rms: [10, 20] as const };
    saved.trials.center.push(oldTrial);
    const [recalculated] = spatialTrialResults(saved).center;
    expect(recalculated.index).toBeCloseTo(0.033, 3);
    expect(oldTrial.index).toBe(0);
  });

  it('drops spatial data on disconnect while keeping the serial session API intact', () => {
    const session = new SensorSession();
    session.begin('serial', 0);
    session.receive(sandboxPacket(100, 12, 15), 100);
    expect(session.spatial.latest).toBeDefined();
    session.close(200);
    expect(session.spatial.latest).toBeUndefined();
  });
});
