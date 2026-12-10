import { useEffect, useReducer, useRef, useState } from 'react';
import {
  Activity, CircleHelp, Cpu, FlaskConical, History, MonitorDot, RadioTower, Timer, TriangleAlert, Usb, X,
} from 'lucide-react';
import { ChannelPicker, DisturbancePanel, EventHistory, ExperimentPanel, SensorMetrics } from './components/InstrumentPanels';
import { SignalChart } from './components/SignalChart';
import { DEMO_INTERVAL, demoPacket } from './lib/demo';
import { duration } from './lib/format';
import { whisker, type SensorId } from './lib/sensor';
import { ArduinoSerial, serialError } from './lib/serial';
import { SensorSession, type SignalStatus } from './lib/session';

const statusLabels: Record<SignalStatus, string> = {
  disconnected: 'Disconnected', connecting: 'Connecting', calibrating: 'Calibrating',
  receiving: 'Receiving data', stale: 'Stale data', disconnecting: 'Disconnecting', demo: 'Simulated data',
};

const navItems = [
  { id: 'monitor', label: 'Live monitor', icon: MonitorDot },
  { id: 'events', label: 'Event history', icon: History },
  { id: 'recording', label: 'Recording', icon: FlaskConical },
] as const;

function Status({ status }: { status: SignalStatus }) {
  return <span className={`status-pill status-${status}`} role="status"><i />{statusLabels[status]}</span>;
}

export default function App() {
  const [session] = useState(() => new SensorSession());
  const [serial] = useState(() => new ArduinoSerial());
  const [, refresh] = useReducer((version: number) => version + 1, 0);
  const [chartKey, bumpChart] = useReducer((version: number) => version + 1, 0);
  const [sensorId, setSensorId] = useState<SensorId>(1);
  const [section, setSection] = useState('monitor');
  const [help, setHelp] = useState(false);
  const demoTimer = useRef<number | null>(null);

  function stopDemo() {
    if (demoTimer.current !== null) window.clearInterval(demoTimer.current);
    demoTimer.current = null;
    session.close(Date.now());
    session.reset('serial');
    bumpChart();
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
    bumpChart();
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
          bumpChart();
          refresh();
        },
        onPacket: packet => session.receive(packet),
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

  function disconnect() {
    session.status = 'disconnecting';
    refresh();
    void serial.disconnect();
  }

  const now = Date.now();
  const { status } = session;
  const demo = status === 'demo';
  const available = demo || status === 'receiving';
  const serialOpen = status === 'receiving' || status === 'calibrating' || status === 'stale' || status === 'disconnecting';
  const channel = session.channels[sensorId];
  const reading = session.liveReading(sensorId);
  const rate = session.rate(now);
  const sessionDuration = session.start === null ? '—' : duration((session.end ?? now) - session.start);

  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#monitor" onClick={() => setSection('monitor')} aria-label="VIBRAWISK live monitor">
        <span className="brand-symbol"><Activity size={26} strokeWidth={2.2} /></span>
        <span className="brand-copy"><strong>VIBRA<span>WISK</span></strong><small>Whisker sensing</small></span>
      </a>
      <nav className="sidebar-nav" aria-label="Workspace">
        <span className="nav-caption">WORKSPACE</span>
        {navItems.map(({ id, label, icon: Icon }) => <a key={id} href={`#${id}`} aria-current={section === id ? 'location' : undefined}
          onClick={() => setSection(id)}><Icon size={19} /><span>{label}</span></a>)}
      </nav>
      <div className="sidebar-footer">
        <button className="setup-toggle" type="button" aria-expanded={help} onClick={() => setHelp(!help)}><CircleHelp size={18} /> Connection help</button>
        <div className="device-card">
          <span className="device-card-icon"><Cpu size={19} /></span>
          <div><strong>{whisker.name}</strong><small>USB serial · 115200 baud</small></div>
        </div>
      </div>
    </aside>

    <div className="workspace">
      <header className="topbar">
        <div className="topbar-device"><RadioTower size={17} /><span>Sensor link</span><Status status={status} /></div>
        <button className="button connect-button" type="button" disabled={status === 'connecting' || status === 'disconnecting'}
          onClick={serialOpen ? disconnect : connect}>
          <Usb size={18} />{serialOpen ? status === 'disconnecting' ? 'Disconnecting…' : 'Disconnect' : status === 'connecting' ? 'Connecting…' : 'Connect device'}
        </button>
      </header>
      <main id="monitor" className="main-content">
        <header className="page-intro">
          <div><h1>Live monitor</h1><p>Biomimetic Whisker Sensing System</p></div>
          <div className="segmented source-control" aria-label="Data source">
            <button type="button" aria-pressed={!demo} onClick={() => { if (demo) stopDemo(); }}><RadioTower size={16} /> Live USB</button>
            <button type="button" aria-pressed={demo} disabled={!demo && status !== 'disconnected'} onClick={startDemo}><FlaskConical size={16} /> Demo</button>
          </div>
        </header>

        {help && <aside className="message-banner help-banner" aria-label="Connection help">
          <CircleHelp size={18} /><p>Open the dashboard directly in desktop Chrome or Edge. Plug the sensor into this computer, close other apps using its serial port, then choose that port under Connect device. Measurements and CSV recordings stay in this browser.</p>
          <button className="icon-button" type="button" aria-label="Close connection help" onClick={() => setHelp(false)}><X size={16} /></button>
        </aside>}
        {session.error && <aside className="message-banner error-banner" role="alert"><TriangleAlert size={18} /><p>{session.error}</p>
          <button className="icon-button" type="button" aria-label="Dismiss USB error" onClick={() => { session.error = ''; refresh(); }}><X size={16} /></button>
        </aside>}
        {status === 'stale' && <div className="message-banner error-banner" role="status"><TriangleAlert size={18} /><p>No valid packet in the last 3 seconds. Check that the selected port is sending VIBRAWISK measurements at 115200 baud.</p></div>}

        <div className="session-bar">
          <div className={demo ? 'session-source demo-source' : 'session-source'}>{demo ? <FlaskConical size={16} /> : <Cpu size={17} />}
            <strong>{demo ? 'Demo mode' : 'Arduino Uno'}</strong><span>{demo ? 'Simulated measurements' : '115200 baud'}</span></div>
          <div className="session-stats"><span><Activity size={16} /><span>Packet rate</span> <strong>{rate === null ? '—' : `${rate.toFixed(1)} Hz`}</strong></span>
            <span><Timer size={16} /><span>Session</span> <strong>{sessionDuration}</strong></span></div>
        </div>

        <ChannelPicker session={session} selected={sensorId} onSelect={setSensorId} />
        <SensorMetrics reading={reading} />
        <div className="instrument-grid">
          <SignalChart key={chartKey + '-' + sensorId} channel={channel} empty={!channel.history.length} ready={available || serialOpen}
            onClear={() => { channel.clearChart(); refresh(); }} onDemo={startDemo} />
          <div className="side-panels">
            <DisturbancePanel channel={channel} reading={reading} />
            <ExperimentPanel session={session} now={now} onChange={refresh} />
          </div>
        </div>
        <EventHistory channel={channel} source={session.source} now={now} />
      </main>
    </div>
  </div>;
}
