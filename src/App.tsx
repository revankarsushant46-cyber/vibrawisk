import { useEffect, useReducer, useRef, useState } from 'react';
import {
  Activity, CircleHelp, Cpu, FlaskConical, Layers2, Maximize, Moon, Pause, Play,
  RadioTower, RotateCcw, Sun, Timer, TriangleAlert, Usb, X,
} from 'lucide-react';
import { CombinedStatus, DetectionStatus, EventHistory, ExperimentPanel, SensorMetrics } from './components/InstrumentPanels';
import { FirmwareEditor } from './components/FirmwareEditor';
import { PerceptionLab } from './components/PerceptionLab';
import { VerdictPanel } from './components/VerdictPanel';
import { SignalChart, windows, type FrozenPlot, type WindowSize } from './components/SignalChart';
import { DEMO_INTERVAL, demoPacket } from './lib/demo';
import { duration } from './lib/format';
import { sensors, whisker, type SensorView } from './lib/sensor';
import { ArduinoSerial, serialError } from './lib/serial';
import { SensorSession, type SignalStatus } from './lib/session';
import { spatialResetEvent, spatialStorageKey } from './lib/spatial';

const statusLabels: Record<SignalStatus, string> = {
  disconnected: 'Disconnected', connecting: 'Connecting', calibrating: 'Calibrating',
  receiving: 'Receiving data', stale: 'Stale data', disconnecting: 'Disconnecting', demo: 'Simulated data',
};

type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  try {
    const preference = localStorage.getItem('vibrawisk-theme');
    if (preference === 'dark' || preference === 'light') return preference;
  } catch {
    // The device's appearance preference also works without storage.
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function Status({ status }: { status: SignalStatus }) {
  return <span className={`tag status-${status}`} role="status"><i className="status-dot" />{statusLabels[status]}</span>;
}

export default function App() {
  const [session] = useState(() => new SensorSession());
  const [serial] = useState(() => new ArduinoSerial());
  const [, refresh] = useReducer((version: number) => version + 1, 0);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [seconds, setSeconds] = useState<WindowSize>(30);
  const [autoscale, setAutoscale] = useState(true);
  const [frozen, setFrozen] = useState<Record<SensorView, FrozenPlot> | null>(null);
  const [help, setHelp] = useState(false);
  const [labOpen, setLabOpen] = useState(() => window.location.hash === '#perception-lab');
  const [labVisited, setLabVisited] = useState(labOpen);
  const demoTimer = useRef<number | null>(null);

  function stopDemo() {
    if (demoTimer.current !== null) window.clearInterval(demoTimer.current);
    demoTimer.current = null;
    session.close(Date.now());
    session.reset('serial');
    setFrozen(null);
    refresh();
  }

  function startDemo() {
    if (session.status !== 'disconnected' || demoTimer.current !== null) return;
    const timestamp = Date.now();
    const beginning = timestamp - 67_500;
    session.begin('demo', beginning);
    for (let time = beginning; time < timestamp; time += DEMO_INTERVAL) {
      session.receive(demoPacket(time, time - beginning));
    }
    demoTimer.current = window.setInterval(() => {
      const time = Date.now();
      session.receive(demoPacket(time, time - beginning));
    }, DEMO_INTERVAL);
    setFrozen(null);
    refresh();
  }

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('demo') === '1') startDemo();
    const timer = window.setInterval(() => {
      if (session.status === 'disconnected' || session.status === 'connecting') return;
      session.checkSignal(Date.now());
      refresh();
    }, 250);
    return () => {
      window.clearInterval(timer);
      if (demoTimer.current !== null) window.clearInterval(demoTimer.current);
      serial.dispose();
    };
  }, [serial, session]);

  useEffect(() => {
    function navigate() {
      const open = window.location.hash === '#perception-lab';
      setLabOpen(open);
      if (open) setLabVisited(true);
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);

  useEffect(() => {
    if (labOpen) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [labOpen]);

  async function connect() {
    if (session.status === 'demo') stopDemo();
    if (session.status !== 'disconnected') return;
    session.error = '';
    session.status = 'connecting';
    refresh();
    try {
      await serial.connect(whisker.baudRate, {
        onOpen: () => {
          session.begin('serial', Date.now());
          setFrozen(null);
          refresh();
        },
        onPacket: packet => session.receive(packet, performance.now()),
        onClose: message => {
          session.close(Date.now(), message);
          refresh();
        },
      });
    } catch (error) {
      session.close(Date.now(), serialError(error));
      refresh();
    }
  }

  async function disconnect() {
    session.status = 'disconnecting';
    refresh();
    await serial.disconnect();
  }

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem('vibrawisk-theme', next);
    } catch {
      // The theme still changes when browser storage is unavailable.
    }
  }

  function togglePause() {
    if (frozen) {
      setFrozen(null);
      return;
    }
    const end = session.combined.latest?.timestamp ?? Date.now();
    setFrozen({
      combined: { end, readings: [...session.combined.history] },
      1: { end, readings: [...session.channels[1].history] },
      2: { end, readings: [...session.channels[2].history] },
    });
  }

  function clearCharts() {
    session.combined.clearChart();
    session.channels[1].clearChart();
    session.channels[2].clearChart();
    if (frozen) {
      const empty = { end: frozen.combined.end, readings: [] };
      setFrozen({ combined: empty, 1: empty, 2: empty });
    }
    refresh();
  }

  const now = Date.now();
  const { status } = session;
  const demo = status === 'demo';
  const serialOpen = status === 'receiving' || status === 'calibrating' || status === 'stale' || status === 'disconnecting';
  const combined = session.liveReading('combined');
  const reporting = sensors.filter(({ id }) => session.liveReading(id)).length;
  const hasHistory = (frozen?.combined.readings ?? session.combined.history).length > 0;
  const plotOptions = (view: SensorView) => ({ seconds, autoscale, frozen: frozen?.[view] ?? null });
  const rate = session.rate(now);
  const sessionDuration = session.start === null ? '—' : duration((session.end ?? now) - session.start);

  return <div className="app-shell" data-theme={theme}>
    <a className="skip-link" href={labOpen ? '#perception-lab' : '#monitor'}>Skip to content</a>
    <header className="masthead">
      <div className="masthead-inner">
        <a className="brand" href="#monitor" aria-label="VIBRAWISK dashboard">
          <span className="brand-symbol"><Activity size={23} /></span>
          <strong>VIBRAWISK</strong>
        </a>
        <nav className="main-nav" aria-label="VIBRAWISK">
          <a href="#verdict">Verdict</a><a href="#signal-details">Signals &amp; recording</a>
          <a href="#perception-lab" aria-current={labOpen ? 'page' : undefined}>Perception Lab</a>
        </nav>
        <div className="masthead-actions">
          <button className="icon-button" type="button" aria-expanded={help} aria-controls={labOpen ? 'lab-connection-help' : 'connection-help'} aria-label="Connection help" title="Connection help" onClick={() => setHelp(!help)}><CircleHelp size={19} /></button>
          <button className="button theme-button" type="button" onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={17} />}<span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          <button className="button connect-button" type="button" disabled={status === 'connecting' || status === 'disconnecting'}
            onClick={serialOpen ? disconnect : connect}>
            <Usb size={18} />{serialOpen ? status === 'disconnecting' ? 'Disconnecting…' : 'Disconnect' : status === 'connecting' ? 'Connecting…' : 'Connect device'}
          </button>
        </div>
      </div>
    </header>
      <main id="monitor" className="main-content" hidden={labOpen}>
        <header className="page-intro">
          <div><h1>Vibration monitor</h1><p>Dual-piezo classification</p></div>
          <div className="page-actions">
            <a href="#perception-lab" className="button lab-mobile-link">Perception Lab</a>
            <div className="segmented source-control" role="group" aria-label="Data source">
              <button type="button" aria-pressed={!demo} onClick={() => { if (demo) stopDemo(); }}><RadioTower size={16} /> Live USB</button>
              <button type="button" aria-pressed={demo} disabled={!demo && status !== 'disconnected'} onClick={startDemo}><FlaskConical size={16} /> Demo</button>
            </div>
            <FirmwareEditor monitoring={serialOpen} afterUpload={() => {
              try { localStorage.removeItem(spatialStorageKey); } catch { /* Storage may be disabled. */ }
              window.dispatchEvent(new Event(spatialResetEvent));
            }} beforeUpload={async () => {
              if (demo) stopDemo();
              if (serialOpen) await disconnect();
            }} />
          </div>
        </header>

        {help && <aside id="connection-help" className="message-banner help-banner" aria-label="Connection help">
          <CircleHelp size={18} /><p>Open the dashboard directly in desktop Chrome or Edge. Plug the sensor into this computer, close other apps using its serial port, then choose that port under Connect device. Measurements and CSV recordings stay in this browser.</p>
          <button className="icon-button" type="button" aria-label="Close connection help" onClick={() => setHelp(false)}><X size={16} /></button>
        </aside>}
        {session.error && <aside className="message-banner error-banner" role="alert"><TriangleAlert size={18} /><p>{session.error}</p>
          <button className="icon-button" type="button" aria-label="Dismiss USB error" onClick={() => { session.error = ''; refresh(); }}><X size={16} /></button>
        </aside>}
        {status === 'stale' && <div className="message-banner error-banner" role="status"><TriangleAlert size={18} /><p>No valid packet in the last 3 seconds. Check that the selected port is sending VIBRAWISK measurements at 115200 baud.</p></div>}

        <div className="session-bar">
          <div className="session-source">{demo ? <FlaskConical size={17} /> : <Cpu size={17} />}
            {!demo && <strong>{whisker.name}</strong>}<Status status={status} /></div>
          <div className="session-stats"><span><Layers2 size={16} /><span>Sensors</span><strong>{reporting} / {sensors.length}</strong></span>
            <span><Activity size={16} /><span>Packet rate</span> <strong>{rate === null ? '—' : `${rate.toFixed(1)} Hz`}</strong></span>
            <span><Timer size={16} /><span>Session</span> <strong>{sessionDuration}</strong></span></div>
        </div>

        <VerdictPanel session={session} now={now} />
        <details id="signal-details" className="signal-details">
          <summary>Signal charts and recording</summary>
          <section id="overview" className="panel combined-panel" aria-labelledby="combined-heading">
          <header className="panel-heading combined-heading">
            <div><h2 id="combined-heading">Combined signal</h2><p>Mean across reporting sensors</p></div>
            <div className="chart-controls" role="group" aria-label="All charts">
              {frozen && <span className="pause-notice" role="status">Charts paused · recording continues</span>}
              <div className="segmented window-control" role="group" aria-label="Chart time window">
                {windows.map(value => <button key={value} type="button" aria-pressed={seconds === value} onClick={() => setSeconds(value)}>{value}s</button>)}
              </div>
              <button className="icon-button" type="button" title={frozen ? 'Resume charts' : 'Pause charts'} aria-label={frozen ? 'Resume charts' : 'Pause charts'} onClick={togglePause} disabled={!hasHistory && !frozen}>
                {frozen ? <Play size={16} /> : <Pause size={16} />}
              </button>
              <button className="icon-button" type="button" title="Clear chart history" aria-label="Clear chart history" onClick={clearCharts} disabled={!hasHistory}><RotateCcw size={16} /></button>
              <button className="icon-button" type="button" title="Autoscale all amplitude charts" aria-label="Autoscale all amplitude charts" aria-pressed={autoscale} onClick={() => setAutoscale(!autoscale)}><Maximize size={16} /></button>
            </div>
          </header>
          <SensorMetrics reading={combined} label="Combined" />
          <SignalChart channel={session.combined} clock={session.combined} theme={theme}
            options={plotOptions('combined')} waiting={serialOpen ? 'Waiting for a valid packet' : 'Connect a device or try Demo'} />
          <CombinedStatus session={session} />
        </section>
        <section id="sensors" className="sensor-section" aria-labelledby="sensors-heading">
          <header className="section-heading"><h2 id="sensors-heading">Individual piezos</h2></header>
          <div className="sensor-grid">
            {sensors.map(({ id, pin }) => {
              const reading = session.liveReading(id);
              const channel = session.channels[id];
              return <article className="panel sensor-panel" key={id} aria-labelledby={'sensor-heading-' + id}>
                <header className="panel-heading"><div className="sensor-title">
                  <h3 id={'sensor-heading-' + id}>Sensor {id}</h3><span className="pin-label" title={'Analog pin ' + pin}>{pin}</span>
                </div><DetectionStatus reading={reading} /></header>
                <SensorMetrics reading={reading} label={'Sensor ' + id} />
                <SignalChart channel={channel} clock={session.combined} theme={theme}
                  options={plotOptions(id)} waiting={`Waiting for Sensor ${id}`} />
                <div className="sensor-foot"><span>Session max <strong>{channel.maximumPeak === null ? '—' : channel.maximumPeak.toFixed(2) + ' ADC'}</strong></span>
                  <span>Events <strong>{channel.eventTotal}</strong></span></div>
              </article>;
            })}
          </div>
        </section>
        <div className="utility-grid">
          <ExperimentPanel session={session} now={now} onChange={refresh} />
          <EventHistory session={session} now={now} />
        </div>
        </details>
      </main>
      {labVisited && <PerceptionLab session={session} visible={labOpen} connectionHelp={help} />}
  </div>;
}
