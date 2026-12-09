import type { SensorReading } from './sensor';

export type Classification =
  | { status: 'uncalibrated' }
  | { status: 'classified'; label: string };

export type DisturbanceClassifier = (readings: readonly SensorReading[]) => Classification;

export const classifyDisturbance: DisturbanceClassifier = () => ({ status: 'uncalibrated' });
