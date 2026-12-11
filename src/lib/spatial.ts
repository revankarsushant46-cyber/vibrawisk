import type { SensorPacket } from './sensor';

export type Pair = readonly [number, number];
export type RmsFormat = 'raw' | 'standard';
export type Region = 'left' | 'center' | 'right';
export type Dominance = 'strong-left' | 'left' | 'balanced' | 'right' | 'strong-right';
export type SpatialState = Dominance | 'idle' | 'weak' | 'uncertain' | 'calibration' | 'waiting';

export const regions = ['left', 'center', 'right'] as const;
export const leftResponseWeight = 1.02;
export const rightResponseWeight = 1.09;
export const spatialStorageKey = 'vibrawisk-spatial-v1';
export const spatialResetEvent = 'vibrawisk-spatial-reset';

export interface NoiseProfile { rms: Pair; variability: Pair }
export interface SpatialTrial { measuredAt: number; rms: Pair }
export interface SpatialProfile {
  format: RmsFormat;
  noise: NoiseProfile;
  sensitivity: [Pair[], Pair[]];
  trials: Record<Region, SpatialTrial[]>;
}

interface Sample {
  at: number;
  rms: Pair;
  contact: boolean;
}

export interface SpatialResult {
  state: SpatialState;
  index: number | null;
  corrected: Pair;
  response: Pair;
  stable: boolean;
  region: Region | null;
}

const empty: Pair = [0, 0];
const windowMs = 500;
const maxGap = 300;

const median = (values: number[]) => {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return (ordered[middle] + ordered[Math.floor((values.length - 1) / 2)]) / 2;
};

export function noiseCorrect(rms: Pair, noise: Pair): Pair {
  return [Math.sqrt(Math.max(0, rms[0] ** 2 - noise[0] ** 2)), Math.sqrt(Math.max(0, rms[1] ** 2 - noise[1] ** 2))];
}

export function referenceFor(profile: SpatialProfile): Pair | null {
  if (profile.sensitivity.some(trials => trials.length < 3)) return null;
  const response: Pair = [median(profile.sensitivity[0].map(rms => noiseCorrect(rms, profile.noise.rms)[0])),
    median(profile.sensitivity[1].map(rms => noiseCorrect(rms, profile.noise.rms)[1]))];
  return response.every(value => Number.isFinite(value) && value > 0) ? response : null;
}

export function minimumSignal(noise: NoiseProfile): Pair {
  const threshold: Pair = [noise.rms[0] + Math.max(0.35, 3 * noise.variability[0]), noise.rms[1] + Math.max(0.35, 3 * noise.variability[1])];
  return noiseCorrect(threshold, noise.rms);
}

export function measureSpatial(rms: Pair, noise: Pair, reference: Pair, minimum: Pair): SpatialResult {
  const corrected = noiseCorrect(rms, noise);
  const response: Pair = [(corrected[0] / reference[0]) * leftResponseWeight, (corrected[1] / reference[1]) * rightResponseWeight];
  const usable = corrected.map((signal, i) => signal >= minimum[i]);
  const [left, right] = response;
  const index = usable.every(Boolean) ? (right - left) / (right + left + 0.000001) : null;
  const state: SpatialState = index === null ? usable.some(Boolean) ? 'weak' : 'idle'
    : index < -0.6 ? 'strong-left' : index < -0.2 ? 'left' : index <= 0.2 ? 'balanced' : index <= 0.6 ? 'right' : 'strong-right';
  return { state, index, corrected, response, stable: true, region: null };
}

type Ranges = Record<Region, Pair>;

function within(index: number, ranges: Ranges): Region | null {
  return regions.find(region => index >= ranges[region][0] && index <= ranges[region][1]) ?? null;
}

export function spatialTrialResults(profile: SpatialProfile) {
  const reference = referenceFor(profile);
  const { noise } = profile;
  const minimum = minimumSignal(noise);
  const recalculate = (trial: SpatialTrial) => ({
    ...trial,
    index: reference ? measureSpatial(trial.rms, noise.rms, reference, minimum).index : null,
  });
  return {
    left: profile.trials.left.map(recalculate),
    center: profile.trials.center.map(recalculate),
    right: profile.trials.right.map(recalculate),
  };
}

export function validateRegions(trials: ReturnType<typeof spatialTrialResults>) {
  if (regions.some(region => trials[region].length < 10)) return { status: 'collecting' as const, ranges: null, matched: 0, total: 0 };
  const range = (region: Region): Pair => {
    const train = trials[region].slice(0, 6).flatMap(trial => trial.index === null ? [] : [trial.index]);
    if (train.length < 6) return [Infinity, -Infinity];
    return [Math.min(...train) - 0.025, Math.max(...train) + 0.025];
  };
  const ranges = { left: range('left'), center: range('center'), right: range('right') };
  let matched = 0;
  let wrong = 0;
  let total = 0;
  let weakest = 4;
  for (const region of regions) {
    let matches = 0;
    for (const trial of trials[region].slice(6, 10)) {
      const predicted = trial.index === null ? null : within(trial.index, ranges);
      if (predicted === region) matches++;
      else if (predicted) wrong++;
      total++;
    }
    matched += matches;
    weakest = Math.min(weakest, matches);
  }
  const separate = regions.every(region => ranges[region][0] <= ranges[region][1])
    && ranges.left[1] < ranges.center[0] && ranges.center[1] < ranges.right[0];
  return separate && wrong === 0 && weakest >= 3
    ? { status: 'validated' as const, ranges, matched, total }
    : { status: 'overlap' as const, ranges: null, matched, total };
}

function stats(samples: Sample[]): NoiseProfile {
  const average = (index: number) => samples.reduce((sum, sample) => sum + sample.rms[index], 0) / samples.length;
  const energy = (index: number) => samples.reduce((sum, sample) => sum + sample.rms[index] ** 2, 0) / samples.length;
  const e1 = energy(0);
  const e2 = energy(1);
  return {
    rms: [Math.sqrt(e1), Math.sqrt(e2)],
    variability: [Math.sqrt(Math.max(0, e1 - average(0) ** 2)), Math.sqrt(Math.max(0, e2 - average(1) ** 2))],
  };
}

export class SpatialEngine {
  private samples: Sample[] = [];
  private deviceTime: number | undefined;
  format: RmsFormat | null = null;
  generation = 0;

  get latest() { return this.samples.at(-1); }

  reset() {
    if (this.samples.length) this.generation++;
    this.samples = [];
    this.format = null;
    this.deviceTime = undefined;
  }

  observe([left, right]: SensorPacket, now: number) {
    if (!right) { this.reset(); return; }
    const format = left.rawRms !== undefined && right.rawRms !== undefined ? 'raw' : 'standard';
    const changedClock = this.deviceTime !== undefined && left.deviceTime !== undefined && left.deviceTime < this.deviceTime;
    if (this.latest && (now < this.latest.at || now - this.latest.at > maxGap || format !== this.format || changedClock)) this.reset();
    this.deviceTime = left.deviceTime;
    this.format = format;
    const rms: Pair = format === 'raw' ? [left.rawRms!, right.rawRms!] : [left.rms, right.rms];
    if (rms.some(value => !Number.isFinite(value) || value < 0 || value > 1023)) { this.reset(); return; }
    const contact = (left.classification ?? 0) >= 2 || (right.classification ?? 0) >= 2 || left.peak > 100 || right.peak > 150;
    this.samples.push({ at: now, rms, contact });
    while (this.samples.length > 220 || now - this.samples[0].at > 12_000) this.samples.shift();
  }

  capture(start: number, end: number) {
    const values = this.samples.filter(sample => sample.at >= start && sample.at <= end);
    if (values.length < 4 || values[0].at - start > maxGap || end - values.at(-1)!.at > maxGap) return null;
    return { ...stats(values), contact: values.some(sample => sample.contact) };
  }

  view(now: number, profile: SpatialProfile | null, trialStart: number | null): SpatialResult {
    const unavailable = (state: SpatialState): SpatialResult => ({ state, index: null, corrected: empty, response: empty, stable: false, region: null });
    const latest = this.latest;
    if (!latest || now - latest.at > maxGap) return unavailable('waiting');
    const reference = profile && referenceFor(profile);
    if (!profile || !reference || this.format !== profile.format) return unavailable('calibration');
    if (trialStart === null) return unavailable('waiting');
    const values = this.samples.filter(sample => sample.at >= Math.max(trialStart, latest.at - 780));
    const intervals = [250, 125, 0].map(offset => {
      const end = latest.at - offset;
      return values.filter(sample => sample.at <= end && end - sample.at <= windowMs);
    });
    if (intervals.at(-1)!.some(sample => sample.contact)) return unavailable('uncertain');
    const minimum = minimumSignal(profile.noise);
    const assessment = validateRegions(spatialTrialResults(profile));
    const results = intervals.map(interval => {
      if (interval.length < 4 || interval.at(-1)!.at - interval[0].at < 250 || interval.some(sample => sample.contact)) return null;
      const result = measureSpatial(stats(interval).rms, profile.noise.rms, reference, minimum);
      const region = assessment.ranges && result.index !== null ? within(result.index, assessment.ranges) : null;
      return { ...result, region };
    });
    const result = results.at(-1);
    if (!result) return unavailable('waiting');
    const stable = results.every(sample => sample && sample.state === result.state && sample.region === result.region);
    return { ...result, state: stable ? result.state : 'uncertain', stable, region: stable ? result.region : null };
  }
}
