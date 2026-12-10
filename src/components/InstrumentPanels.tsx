import { useState } from 'react';
import {
  ChevronDown, Circle, Download, FlaskConical, History, Square,
} from 'lucide-react';
import { classifyDisturbance } from '../lib/classification';
import { downloadExperiment, experimentPresets } from '../lib/experiment';
import { clockTime, duration } from '../lib/format';
import type { SensorSession } from '../lib/session';
import type { SensorReading, SensorView } from '../lib/sensor';

const metrics = [
  { key: 'peak', label: 'Peak', unit: 'ADC', tone: 'trace-peak' },
  { key: 'rms', label: 'RMS', unit: 'ADC', tone: 'trace-rms' },
  { key: 'smoothRMS', label: 'Smoothed RMS', unit: 'ADC', tone: 'trace-smooth' },
  { key: 'intensity', label: 'Intensity', unit: '%', tone: null },
] as const;

export function DetectionStatus({ reading }: { reading: SensorReading | null }) {
  const state = reading ? reading.detected ? 'Detected' : 'Idle' : 'No signal';
  return <span className={reading?.detected ? 'tag detected-tag' : 'tag'}><i className="status-dot" />{state}</span>;
}

export function SensorMetrics({ reading, label }: { reading: SensorReading | null; label: string }) {
  return <dl className="metrics-grid" aria-label={label + ' readings'}>
    {metrics.map(({ key, label: metric, unit, tone }) => <div className="metric" key={key}>
      <dt>{tone && <i className={tone} />}{metric}</dt>
      <dd>{reading ? reading[key].toFixed(2) : '—'}<small>{unit}</small></dd>
    </div>)}
  </dl>;
}

export function CombinedStatus({ session }: { session: SensorSession }) {
  const reading = session.liveReading('combined');
  const classification = classifyDisturbance(session.combined.history);
  return <div className="sensor-foot combined-foot">
    <span className="combined-detection"><DetectionStatus reading={reading} /> Either sensor can trigger detection</span>
    <span>Combined events <strong>{session.combined.eventTotal}</strong></span>
    <span>Classifier <strong>{classification.status === 'uncalibrated' ? 'Uncalibrated' : classification.label}</strong></span>
  </div>;
}

export function ExperimentPanel({ session, now, onChange }: { session: SensorSession; now: number; onChange: () => void }) {
  const [preset, setPreset] = useState<string>('Baseline');
  const [custom, setCustom] = useState('');
  const experiment = session.experiment;
  const recording = !!experiment && experiment.end === null;
  const count = experiment?.readings.length ?? 0;
  const label = preset === 'Custom label' ? custom.trim() : preset;
  const canStart = (session.status === 'receiving' || session.status === 'demo') && label.length > 0;
  const captureStatus = recording ? 'Recording' : experiment?.full ? 'Sample limit reached' : experiment ? 'Stopped' : 'Ready';

  return <section id="recording" className="panel experiment-panel" aria-labelledby="experiment-heading">
    <div className="panel-heading compact-heading"><div className="heading-with-icon">
      <span className="heading-icon"><FlaskConical size={19} /></span><div><h2 id="experiment-heading">Experiment</h2><p>Records every reporting sensor</p></div>
    </div><span role="status" className={`tag ${recording ? 'recording-tag' : ''}`}>{captureStatus}</span></div>
    <label className="field-label" htmlFor="experiment-label">Experiment label</label>
    <div className="select-control"><select id="experiment-label" value={preset} disabled={recording} onChange={event => setPreset(event.target.value)}>
      {experimentPresets.map(item => <option key={item}>{item}</option>)}
    </select><ChevronDown size={16} /></div>
    {preset === 'Custom label' && <input className="custom-label" aria-label="Custom experiment label" placeholder="Enter a label" maxLength={120}
      value={custom} disabled={recording} onChange={event => setCustom(event.target.value)} />}
    <div className="capture-stats">
      <span><small>Duration</small><strong>{duration(experiment ? (experiment.end ?? now) - experiment.start : 0)}</strong></span>
      <span><small>Sensor readings</small><strong>{count.toLocaleString()}</strong></span>
    </div>
    <div className="capture-actions">
      <button className={`button record-button ${recording ? 'stop-button' : ''}`} type="button" disabled={!recording && !canStart} onClick={() => {
        if (recording) session.stopRecording(Date.now());
        else session.startRecording(label, Date.now());
        onChange();
      }}>{recording ? <Square size={13} fill="currentColor" /> : <Circle size={13} fill="currentColor" />}{recording ? 'Stop recording' : 'Start recording'}</button>
      <button className="button export-button" type="button" disabled={!count} onClick={() => { if (experiment) downloadExperiment(experiment); }}>
        <Download size={16} /> CSV
      </button>
    </div>
    {experiment?.source === 'demo' && <p className="capture-note">This capture contains simulated data.</p>}
  </section>;
}

const eventFilters = [
  { id: 'combined', label: 'Combined' },
  { id: 1, label: 'Sensor 1' },
  { id: 2, label: 'Sensor 2' },
] as const;

export function EventHistory({ session, now }: { session: SensorSession; now: number }) {
  const [selected, setSelected] = useState<SensorView>('combined');
  const channel = selected === 'combined' ? session.combined : session.channels[selected];
  const isCombined = selected === 'combined';
  return <section id="events" className="panel event-panel" aria-labelledby="events-heading">
    <div className="panel-heading"><div className="heading-with-icon">
      <span className="heading-icon"><History size={19} /></span><div><h2 id="events-heading">Event history</h2><p>{session.source === 'demo' ? 'Simulated disturbances' : 'Disturbances in this session'}</p></div>
    </div><div className="segmented" role="group" aria-label="Event history sensor">
      {eventFilters.map(({id, label}) => <button key={id} type="button" aria-pressed={id === selected} onClick={() => setSelected(id)}>{label}</button>)}
    </div></div>
    <div className="event-table-wrap"><table>
      <thead><tr><th scope="col">Timestamp</th><th scope="col">{isCombined ? 'Maximum mean peak' : 'Maximum peak'}</th><th scope="col">{isCombined ? 'Mean RMS at peak' : 'RMS at peak'}</th><th scope="col">Duration</th><th scope="col">Status</th></tr></thead>
      <tbody>{channel.events.length ? channel.events.map(event => <tr key={event.id}>
        <td><time dateTime={new Date(event.start).toISOString()}>{clockTime(event.start)}</time></td>
        <td>{event.maximumPeak.toFixed(2)} <span>ADC</span></td>
        <td>{event.rmsAtPeak.toFixed(2)} <span>ADC</span></td>
        <td>{(Math.max(0, (event.end ?? channel.latest?.timestamp ?? now) - event.start) / 1000).toFixed(2)} s</td>
        <td><span className={`tag ${event.end === null ? 'event-active' : ''}`}>{event.end === null ? 'Active' : event.interrupted ? 'Interrupted' : event.partial ? 'Partial' : 'Complete'}</span></td>
      </tr>) : <tr><td className="empty-events" colSpan={5}>No disturbances captured yet.</td></tr>}</tbody>
    </table></div>
  </section>;
}
