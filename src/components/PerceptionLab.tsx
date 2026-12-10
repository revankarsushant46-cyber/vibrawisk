import { useEffect, useId, useRef, useState } from 'react';
import { Activity, ArrowLeft, ArrowLeftRight, ArrowRight, CircleHelp, FlaskConical, Maximize, Minimize, RadioTower, ScanLine, SlidersHorizontal, Usb } from 'lucide-react';
import { classLabels } from '../lib/classification';
import { classifyLabPeak, type DirectionResult, type DirectionSettings, type Pattern, type TimingSource } from '../lib/direction';
import { sandboxPacket, scenarios, type Scenario } from '../lib/labScenarios';
import { SensorSession, type SignalStatus } from '../lib/session';
import { sensors, type SensorId, type SensorReading } from '../lib/sensor';
import { SpatialLab } from './SpatialLab';
import './PerceptionLab.css';

const patternTitles: Record<Pattern, string> = {
  'left-to-right': 'Left → Right',
  'right-to-left': 'Right → Left',
  simultaneous: 'Simultaneous',
  uncertain: 'Uncertain',
};

const timingLabels: Record<TimingSource, string> = {
  arduino: 'Arduino clock', browser: 'Browser arrival time', sandbox: 'Simulated timing',
};

const scenarioIcons = { rightward: ArrowRight, leftward: ArrowLeft, both: ArrowLeftRight, left: RadioTower, right: RadioTower, mixed: Activity };
const connectionLabels: Partial<Record<SignalStatus, string>> = {
  calibrating: 'Calibrating sensors', stale: 'Signal stale', connecting: 'Connecting', disconnecting: 'Disconnecting',
};

const settingsControls = [
  { key: 'simultaneousMs', label: 'Simultaneous window', min: 50, max: 300, step: 10 },
  { key: 'sequenceMs', label: 'Sequence window', min: 600, max: 2500, step: 50 },
  { key: 'holdMs', label: 'Result hold', min: 1000, max: 5000, step: 100 },
] as const;

function activationDelay(result: DirectionResult) {
  return Math.round(result.delayMs).toLocaleString();
}

function SensingField({ readings, result, pending }: {
  readings: readonly [SensorReading | null, SensorReading | null];
  result: DirectionResult | null;
  pending: SensorId | undefined;
}) {
  const grid = useId();
  const arrow = useId();
  const pattern = result?.pattern;
  return <section className="lab-field" aria-labelledby="field-title" data-pattern={pattern}>
    <header className="lab-field-header">
      <div><p className="lab-label"><ScanLine size={15} /> Sensor map</p><h2 id="field-title">Whisker sensing field</h2></div>
      <span className="lab-field-scale">1D · <span>2 CHANNELS</span></span>
    </header>
    <svg className="lab-field-plot" viewBox="0 0 760 325" role="img" aria-label="Horizontal sensing field with sensor one on the left and sensor two on the right">
      <defs>
        <pattern id={grid} width="28" height="28" patternUnits="userSpaceOnUse"><path d="M 28 0 H 0 V 28" fill="none" className="lab-grid-line" /></pattern>
        <marker id={arrow} viewBox="0 0 12 12" refX="10" refY="6" markerWidth="12" markerHeight="12" orient="auto" markerUnits="userSpaceOnUse"><path d="M2 1L10 6L2 11" fill="none" stroke="#ffc66d" strokeWidth="2" /></marker>
      </defs>
      <rect width="760" height="325" fill={'url(#' + grid + ')'} />
      <g className="lab-radar">
        <circle cx="380" cy="286" r="74" /><circle cx="380" cy="286" r="141" /><circle cx="380" cy="286" r="209" /><circle cx="380" cy="286" r="276" />
        <path d="M380 286V13 M380 286L151 121 M380 286L609 121 M380 286L32 205 M380 286L728 205" />
      </g>
      <rect x="132" y="51" width="496" height="225" rx="16" className="lab-zone" />
      <line x1="100" y1="176" x2="660" y2="176" className="lab-axis" />
      <line x1="380" y1="38" x2="380" y2="277" className="lab-axis" />
      {(pattern === 'left-to-right' || pattern === 'right-to-left') && <g key={result?.id}>
        <line x1={pattern === 'left-to-right' ? 246 : 514} x2={pattern === 'left-to-right' ? 514 : 246}
          y1="176" y2="176" className="lab-trail" markerEnd={'url(#' + arrow + ')'} />
        <circle cx="380" cy="176" r="5" className="lab-trail-beacon" />
      </g>}
      {sensors.map(({ id }, index) => {
        const reading = readings[index];
        const x = id === 1 ? 202 : 558;
        const matched = Boolean(result);
        return <g key={id} transform={'translate(' + x + ' 176)'} className="lab-whisker"
          data-active={reading?.detected ?? false} data-marked={pending === id || matched}
          style={{ opacity: reading ? 1 : .65 }}>
          <circle r={83 + (reading?.intensity ?? 0) * .3} className="lab-wave lab-outer-wave" /><circle r="61" className="lab-wave" /><circle r="41" className="lab-wave" />
          <path d="M0 -27 C-16 -50 -21 -80 8 -115" className="lab-curve" />
          <circle r="25" className="lab-disc" />
          <text y="7" textAnchor="middle" className="lab-disc-label">S{id}</text>
          <text y="120" textAnchor="middle" className="lab-axis-label">{id === 1 ? 'LEFT' : 'RIGHT'}</text>
        </g>;
      })}
      <text x="380" y="296" textAnchor="middle" className="lab-axis-label">CENTER</text>
    </svg>
    <footer className="lab-field-legend">
      <span><i /> Sensor response</span><span><i /> Matched activation</span>
    </footer>
  </section>;
}

function SensorCard({ id, pin, reading, session }: { id: SensorId; pin: string; reading: SensorReading | null; session: SensorSession }) {
  const event = session.channels[id].events[0];
  const code = reading?.detected
    ? event?.firmwareClass ?? classifyLabPeak(id, event?.maximumPeak ?? reading.peak) : 0;
  return <article className="lab-sensor panel" data-active={reading?.detected ?? false}>
    <div className="lab-sensor-top"><span className="lab-sensor-id">S{id}</span>
      <div><h3>Sensor {id}</h3><p>{id === 1 ? 'Left whisker' : 'Right whisker'} · {pin}</p></div>
      <span className="lab-sensor-state"><i />{!reading ? 'No signal' : reading.detected ? 'Active' : 'Quiet'}</span>
    </div>
    <div className="lab-sensor-value"><div><span>Peak</span><p>{reading ? reading.peak.toFixed(1) : '—'} <small>ADC</small></p></div>
      <div><span>Classification</span><strong>{!reading ? '—' : code === 0 && reading.detected ? 'Below class threshold' : classLabels[code]}</strong></div></div>
    <div className="lab-intensity"><span>Intensity</span><meter min="0" max="100" value={reading?.intensity ?? 0} aria-label={'Sensor ' + id + ' intensity'} /><strong>{reading ? Math.round(reading.intensity) + '%' : '—'}</strong></div>
  </article>;
}

export function PerceptionLab({ session, visible, connectionHelp }: { session: SensorSession; visible: boolean; connectionHelp: boolean }) {
  const [source, setSource] = useState<'serial' | 'sandbox'>(() => session.status === 'disconnected' ? 'sandbox' : 'serial');
  const [sandbox] = useState(() => {
    const simulation = new SensorSession(true);
    const epoch = Date.now();
    simulation.begin('demo', epoch);
    simulation.receive(sandboxPacket(epoch), performance.now());
    return simulation;
  });
  const [settings, setSettings] = useState<DirectionSettings>(() => ({ ...session.direction.settings }));
  const [, setTick] = useState(0);
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [spatialOpen, setSpatialOpen] = useState(false);
  const [spatialVisited, setSpatialVisited] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const sandboxTimers = useRef<number[]>([]);
  const simulated = source === 'sandbox';
  const selected = simulated ? sandbox : session;
  const now = performance.now();
  const live = !simulated && session.source === 'serial' && session.status === 'receiving';
  const readings = [live || simulated ? selected.liveReading(1) : null, live || simulated ? selected.liveReading(2) : null] as const;
  const view = selected.direction.view(now);
  const current = live || simulated;
  const latest = selected.direction.history[0];
  const result = current ? view.result : null;
  const pending = current ? view.pending : null;
  const lone = readings[0]?.detected !== readings[1]?.detected
    ? readings[0]?.detected ? 'Left only' : readings[1]?.detected ? 'Right only' : null : null;
  const liveStatus = session.source === 'demo' ? 'Dashboard demo is running'
    : session.status === 'receiving' ? readings[1] ? 'Receiving USB data' : 'Waiting for Sensor 2'
    : connectionLabels[session.status] ?? 'Arduino disconnected';
  const title = result ? patternTitles[result.pattern] : pending ? 'Awaiting sensor ' + (pending.sensor === 1 ? '2' : '1')
    : lone ?? (readings[0]?.detected && readings[1]?.detected ? 'Both active' : current ? 'Ready to detect' : 'Waiting for signal');

  useEffect(() => {
    if (!visible || !simulated) return;
    const interval = window.setInterval(() => setTick(tick => tick + 1), 100);
    return () => window.clearInterval(interval);
  }, [visible, simulated]);

  useEffect(() => {
    if (!visible && root.current && document.fullscreenElement === root.current) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, [visible]);

  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      sandboxTimers.current.forEach(timer => window.clearTimeout(timer));
    };
  }, []);

  function runScenario(next: Scenario) {
    sandboxTimers.current.forEach(timer => window.clearTimeout(timer));
    setScenario(next);
    const start = performance.now();
    const epoch = Date.now();
    sandbox.direction.clearSignal();
    sandbox.receive(sandboxPacket(epoch), start);
    sandboxTimers.current = scenarios[next].frames.map(([at, left, right]) => window.setTimeout(() => {
      sandbox.receive(sandboxPacket(epoch + at, left, right), start + at);
      setTick(tick => tick + 1);
    }, at));
  }

  function changeSetting(key: keyof DirectionSettings, value: number) {
    const next = { ...settings, [key]: value };
    session.direction.configure(next);
    sandbox.direction.configure(next);
    setSettings(next);
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === root.current) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    } catch {
      // Fullscreen is optional in embedded browsers.
    }
  }

  return <main className="main-content perception-lab" id="perception-lab" ref={root} hidden={!visible} aria-labelledby="lab-title">
    <header className="lab-intro">
      <div><a className="lab-back" href="#monitor"><ArrowLeft size={15} /> Dashboard</a><h1 id="lab-title">Perception Lab</h1>
        <p>See which whisker activates first and how the two signals relate.</p></div>
      <div className="lab-controls">
        <div className="segmented lab-source" role="group" aria-label="Perception Lab source">
          <button type="button" aria-pressed={!simulated} onClick={() => setSource('serial')}><Usb size={16} /> Live USB</button>
          <button type="button" aria-pressed={simulated} onClick={() => setSource('sandbox')}><FlaskConical size={16} /> Sandbox</button>
        </div>
        {document.fullscreenEnabled && <button type="button" className="icon-button" aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} onClick={() => void toggleFullscreen()}>
          {fullscreen ? <Minimize size={19} /> : <Maximize size={19} />}
        </button>}
      </div>
    </header>

    {connectionHelp && <aside className="message-banner help-banner" id="lab-connection-help">
      <CircleHelp size={18} /> Use desktop Chrome or Edge, select Connect device, and choose the Arduino’s local serial port.
    </aside>}
    {!simulated && session.error && <p className="message-banner error-banner" role="alert">{session.error}</p>}

    <nav className="segmented spatial-modes" aria-label="Perception method">
      <button type="button" aria-pressed={!spatialOpen} onClick={() => setSpatialOpen(false)}>Activation order</button>
      <button type="button" aria-pressed={spatialOpen} onClick={() => { setSpatialOpen(true); setSpatialVisited(true); }}>Remote Spatial Sensing</button>
    </nav>
    {spatialVisited && <SpatialLab session={session} simulated={simulated} shown={visible && spatialOpen}
      temporal={result ? patternTitles[result.pattern] : pending ? 'Awaiting second sensor' : 'No matched sequence'} />}

    <div hidden={spatialOpen}>
    <div className="lab-workspace">
      <SensingField readings={readings} result={result} pending={pending?.sensor} />
      <section className="lab-result panel" aria-labelledby="sequence-heading" data-pattern={result?.pattern}>
        <div className="lab-result-top"><p id="sequence-heading" className="lab-label"><Activity size={15} /> Activation sequence</p>
          <span data-simulated={simulated} data-connected={live} className="lab-source-badge"><i />{simulated ? 'Simulated data' : liveStatus}</span></div>
        <div className="lab-verdict" role="status" aria-atomic="true">
          <h2>{title}</h2>
          <p>{result?.pattern === 'uncertain' ? 'These activations did not share a clear signal class.'
            : result?.pattern === 'simultaneous' ? 'Both activated within the simultaneous window.'
            : result ? 'Matched activation order' : pending ? 'Waiting for the other whisker to activate.'
            : simulated ? 'Choose a scenario to send a synthetic signal.' : live ? 'Activate the whiskers in sequence.' : 'Use Connect device in the masthead to begin.'}</p>
        </div>
        <dl className="lab-delay"><dt>Activation delay</dt><dd>{result ? activationDelay(result) : '—'} <span>ms</span></dd></dl>
        <dl className="lab-order">
          <div><dt>First</dt><dd>{result?.pattern === 'simultaneous' ? 'Together' : result ? 'Sensor ' + result.first.sensor : pending ? 'Sensor ' + pending.sensor : '—'}</dd></div>
          <div><dt>Second</dt><dd>{result?.pattern === 'simultaneous' ? 'Together' : result ? 'Sensor ' + result.second.sensor : '—'}</dd></div>
        </dl>
        <p className="lab-clock">{view.timing ? timingLabels[view.timing] : simulated ? 'Simulated timing' : 'Timing appears with incoming packets.'}</p>
      </section>
    </div>

    <div className="lab-sensors">
      {sensors.map(({ id, pin }, index) => <SensorCard key={id} id={id} pin={pin} reading={readings[index]} session={selected} />)}
    </div>

    <div className="lab-tools">
      <section className="lab-scenarios panel" aria-labelledby="lab-scenarios-title">
        <div className="lab-section-heading"><div><h2 id="lab-scenarios-title">{simulated ? 'Test a scenario' : 'Test with the whiskers'}</h2>
          <p>{simulated ? 'These signals stay separate from USB readings and recordings.' : 'Start with both whiskers still, then activate each in turn.'}</p></div></div>
        {simulated ? <div className="lab-scenario-grid">
          {(Object.keys(scenarios) as Scenario[]).map(key => {
            const Icon = scenarioIcons[key];
            return <button type="button" className="lab-scenario" key={key} data-selected={scenario === key} onClick={() => runScenario(key)}><Icon size={17} />{scenarios[key].label}</button>;
          })}
        </div> : <ol className="lab-guide">
          <li>Gently blow on S1, then S2 within the sequence window.</li>
          <li>Reverse the order to check the opposite result.</li>
          <li>Activate both together to test simultaneous detection.</li>
        </ol>}
      </section>

      <section className="lab-history panel" aria-labelledby="lab-history-title">
        <div className="lab-section-heading"><div><h2 id="lab-history-title">Sequence history</h2>
          <p>{latest ? 'Most recent matches from this source.' : 'Matched sequences will appear here.'}</p></div></div>
        {latest && <ul>{selected.direction.history.slice(0, 4).map(pair => <li key={pair.id}>
          <span><strong>{patternTitles[pair.pattern]}</strong><small>{new Date(pair.second.epoch).toLocaleTimeString()}</small></span>
          <b>{activationDelay(pair)} ms</b>
        </li>)}</ul>}
      </section>
    </div>

    <details className="lab-settings panel">
      <summary><SlidersHorizontal size={17} /> Timing settings</summary>
      <div className="lab-setting-grid">{settingsControls.map(({ key, label, min, max, step }) =>
        <label key={key}><span>{label}<strong>{settings[key]} ms</strong></span>
          <input type="range" min={min} max={max} step={step} value={settings[key]} onChange={event => changeSetting(key, Number(event.currentTarget.value))} /></label>)}</div>
    </details>
    <p className="lab-footnote"><CircleHelp size={16} /> The field visualizes sensor activation order. The whiskers have fixed positions, and the graphic does not measure an object’s position or speed.</p>
    </div>
  </main>;
}
