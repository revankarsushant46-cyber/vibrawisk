import type { SensorId, SensorReading, Source } from './sensor';

export const experimentPresets = ['Baseline', 'Gentle touch', 'Strong touch', 'Airflow', 'Object wake', 'Custom label'] as const;
export const MAX_RECORDED_READINGS = 200_000;

export interface Experiment {
  label: string;
  source: Source;
  start: number;
  end: number | null;
  readings: Array<SensorReading & { sensor: SensorId }>;
  full: boolean;
}

function csvText(value: string) {
  // Protect spreadsheet users from labels interpreted as formulas.
  const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function experimentCsv(experiment: Experiment) {
  const label = csvText(experiment.label);
  const lines = experiment.readings.map(reading => [
    new Date(reading.timestamp).toISOString(),
    Math.max(0, reading.timestamp - experiment.start),
    experiment.source,
    label,
    reading.peak,
    reading.rms,
    reading.smoothRMS,
    reading.intensity,
    reading.detected ? 100 : 0,
    reading.sensor,
  ].join(','));
  return [
    'timestamp_utc,elapsed_ms,source,experiment_label,peak_adc,rms_adc,smoothed_rms_adc,intensity_percent,detection,sensor',
    ...lines,
  ].join('\r\n') + '\r\n';
}

export function downloadExperiment(experiment: Experiment) {
  const url = URL.createObjectURL(new Blob([experimentCsv(experiment)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  const date = new Date(experiment.start).toISOString().replaceAll(':', '-');
  link.href = url;
  link.download = `vibrawisk-${experiment.source}-${date}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
