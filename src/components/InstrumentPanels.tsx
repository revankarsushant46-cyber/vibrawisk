import { useState, type CSSProperties } from 'react';
import {
  Activity, AudioLines, ArrowUpRight, ChevronDown, Circle, Download, Fingerprint, FlaskConical,
  Gauge, History, Radio, Square, Waves, Zap, type LucideIcon,
} from 'lucide-react';
import { classifyDisturbance } from '../lib/classification';
import { downloadExperiment, experimentPresets } from '../lib/experiment';
import { clockTime, duration } from '../lib/format';
import type { SensorChannel, SensorSession } from '../lib/session';
import { sensors, type SensorId, type SensorReading, type Source } from '../lib/sensor';

export function ChannelPicker({ session, selected, onSelect }: {
  session: SensorSession; selected: SensorId; onSelect: (sensor: SensorId) => void;
}) {
  return <div className="channel-picker" role="group" aria-label="Display sensor">
    {sensors.map(({ id, pin }) => {
      const reading = session.liveReading(id);
      return <button className="channel-button" key={id} type="button" aria-pressed={selected === id} onClick={() => onSelect(id)}>
        <span className="channel-title"><Activity size={16} /><strong>Sensor {id}</strong><span className="channel-pin">{pin}</span></span>
        <span className="channel-snapshot">
          <span className={reading?.detected ? 'channel-state channel-detected' : 'channel-state'}>
            {reading ? reading.detected ? 'Detected' : 'Idle' : 'No signal'}
          </span>
          {reading && <span className="channel-peak" title="Peak amplitude">{reading.peak.toFixed(2)} ADC</span>}
        </span>
      </button>;
    })}
  </div>;
}

function MetricCard({ label, value, unit, icon: Icon, color }: {
  label: string; value: number | null; unit: string; icon: LucideIcon; color: string;
}) {
  return <article className="panel metric-card" style={{ '--metric-accent': color } as CSSProperties}>
    <div className="metric-top"><span className="metric-icon"><Icon size={17} /></span><h2>{label}</h2></div>
    <div className="metric-number"><span>{value === null ? '—' : value.toFixed(2)}</span><small>{unit}</small></div>
  </article>;
}

export function SensorMetrics({ reading }: { reading: SensorReading | null }) {
  return <div className="metrics-grid" aria-label="Latest sensor measurements">
    <MetricCard label="Peak amplitude" value={reading?.peak ?? null} unit="ADC" icon={AudioLines} color="#62e4e4" />
    <MetricCard label="RMS vibration" value={reading?.rms ?? null} unit="ADC" icon={Activity} color="#b2a4ff" />
    <MetricCard label="Smoothed RMS" value={reading?.smoothRMS ?? null} unit="ADC" icon={Waves} color="#7ab5ff" />
    <MetricCard label="Relative intensity" value={reading?.intensity ?? null} unit="%" icon={Gauge} color="#ffbc7d" />
  </div>;
}

export function DisturbancePanel({ channel, reading }: { channel: SensorChannel; reading: SensorReading | null }) {
  const state = reading ? reading.detected ? 'Detected' : 'Idle' : 'No signal';
  const classification = classifyDisturbance(channel.history);
  return <section className="panel disturbance-panel" aria-labelledby="disturbance-heading">
    <div className="panel-heading compact-heading"><div className="heading-with-icon">
      <span className="heading-icon"><Radio size={19} /></span><h2 id="disturbance-heading">Disturbance</h2>
    </div></div>
    <div className={`detection-state ${reading?.detected ? 'detected' : ''}`}>
      <span className="detection-icon"><Zap size={23} /></span>
      <div><span className="eyebrow">Detection state</span><strong role="status">{state}</strong></div>
    </div>
    <div className="intensity-readout">
      <div className="intensity-label"><span>Relative intensity</span><strong>{reading ? `${reading.intensity.toFixed(1)}%` : '—'}</strong></div>
      <div className="meter" role="meter" aria-label="Relative intensity" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={reading?.intensity ?? 0} aria-valuetext={reading ? undefined : 'No signal'}>
        {Array.from({ length: 20 }, (_, index) => <i key={index} style={{ '--fill': `${Math.max(0, Math.min(1, (reading?.intensity ?? 0) / 5 - index)) * 100}%` } as CSSProperties} />)}
      </div>
      <div className="meter-scale"><span>0%</span><span>50%</span><span>100%</span></div>
    </div>
    <div className="summary-grid">
      <div className="summary-card"><span><ArrowUpRight size={14} /> Max peak</span><strong>{channel.maximumPeak?.toFixed(2) ?? '—'}{channel.maximumPeak !== null && <small> ADC</small>}</strong></div>
      <div className="summary-card"><span><Zap size={14} /> Total events</span><strong>{channel.eventTotal}</strong></div>
    </div>
    <div className="classification"><span><Fingerprint size={16} /> Classification</span><span className="tag">{classification.status === 'uncalibrated' ? 'Uncalibrated' : classification.label}</span></div>
  </section>;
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
      <span className="heading-icon"><FlaskConical size={19} /></span><h2 id="experiment-heading">Experiment</h2>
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

export function EventHistory({ channel, source, now }: { channel: SensorChannel; source: Source; now: number }) {
  return <section id="events" className="panel event-panel" aria-labelledby="events-heading">
    <div className="panel-heading"><div className="heading-with-icon">
      <span className="heading-icon"><History size={19} /></span><div><h2 id="events-heading">Event history</h2><p>Sensor {channel.id} disturbances during this session</p></div>
    </div><span className="tag">{source === 'demo' ? 'Demo data' : `${channel.events.length} shown`}</span></div>
    <div className="event-table-wrap"><table>
      <thead><tr><th scope="col">Timestamp</th><th scope="col">Maximum peak</th><th scope="col">RMS at peak</th><th scope="col">Duration</th><th scope="col">Status</th></tr></thead>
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
