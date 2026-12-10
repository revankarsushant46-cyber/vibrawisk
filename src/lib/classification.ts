import type { SensorId } from './sensor';

export type ClassCode = 0 | 1 | 2 | 3;
export type ActiveClass = Exclude<ClassCode, 0>;

export const classLabels: Record<ClassCode, string> = {
  0: 'Idle',
  1: 'Blow / airflow',
  2: 'Soft touch',
  3: 'Large disturbance',
};

export function parseClass(value: string): ClassCode | undefined {
  return /^[0-3]$/.test(value) ? Number(value) as ClassCode : undefined;
}

export function estimateClass(sensor: SensorId, peak: number): ActiveClass {
  const thresholds = sensor === 1 ? [30, 100] : [100, 300];
  if (peak <= thresholds[0]) return 1;
  if (peak <= thresholds[1]) return 2;
  return 3;
}
