import { useRef, useState, type ChangeEvent } from 'react';
import { ChevronDown, CodeXml, Download, Play, X } from 'lucide-react';
import starter from '../firmware/Vibrawisk.ino?raw';

const helperUrl = 'http://127.0.0.1:43170';
const maxBytes = 128 * 1024;
const storageKey = 'vibrawisk-sketch';

interface Port {
  address: string;
  label: string;
}

interface HelperResponse {
  message?: string;
  log?: string;
  ports?: Port[];
  retried?: boolean;
}

function savedSketch() {
  try {
    return localStorage.getItem(storageKey) ?? starter;
  } catch {
    return starter;
  }
}

async function callHelper(path: string, token: string, body?: { source: string; port?: string }) {
  const options: RequestInit & { targetAddressSpace: 'loopback' } = {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    redirect: 'error',
    targetAddressSpace: 'loopback',
    signal: AbortSignal.timeout(path === '/api/upload' ? 235_000 : body ? 135_000 : 20_000),
  };
  const response = await fetch(helperUrl + path, options);
  const data: HelperResponse = await response.json();
  return { ok: response.ok, code: response.status, ...data };
}

export function FirmwareEditor({ beforeUpload, afterUpload, monitoring }: {
  beforeUpload: () => Promise<void>; afterUpload: () => void; monitoring: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState(savedSketch);
  const [token, setToken] = useState('');
  const [ports, setPorts] = useState<Port[] | null>(null);
  const [port, setPort] = useState('');
  const [operation, setOperation] = useState<'pair' | 'compile' | 'upload' | null>(null);
  const [result, setResult] = useState<{ message: string; error: boolean; log?: string } | null>(null);
  const busy = operation !== null;

  function updateSource(value: string) {
    setSource(value);
    try {
      localStorage.setItem(storageKey, value);
    } catch {
      // The sketch can still be edited and uploaded without local storage.
    }
  }

  async function openSketch(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > maxBytes) {
      setResult({ message: 'Choose a sketch no larger than 128 KB.', error: true });
      return;
    }
    try {
      updateSource(await file.text());
      setResult(null);
    } catch {
      setResult({ message: 'Could not read the sketch file.', error: true });
    }
  }

  async function run(action: 'pair' | 'compile' | 'upload') {
    if (busy) return;
    if (action !== 'pair' && (!source.trim() || new TextEncoder().encode(source).length > maxBytes)) {
      setResult({ message: 'Enter an Arduino sketch no larger than 128 KB.', error: true });
      return;
    }
    setOperation(action);
    setResult(null);
    try {
      if (action === 'upload') await beforeUpload();
      const data = await callHelper(action === 'pair' ? '/api/ports' : '/api/' + action, token.trim(),
        action === 'pair' ? undefined : { source, ...(action === 'upload' ? { port } : {}) });
      if (data.ok && action === 'upload') afterUpload();
      if (action === 'pair' || data.code === 401) {
        const found = data.ok ? data.ports ?? [] : null;
        setPorts(found);
        setPort(previous => found?.find(item => item.address === previous)?.address ?? (found?.length === 1 ? found[0].address : ''));
      }
      setResult({
        message: data.ok && action === 'upload'
          ? (data.retried ? 'Sketch uploaded after one retry.' : 'Sketch uploaded.') + ' Close this panel and select Connect device to resume monitoring.'
          : data.message ?? (data.ports?.length ? 'Helper connected. Choose the Uno’s port.' : 'Helper connected. Plug in the Uno and refresh ports.'),
        error: !data.ok,
        log: data.log,
      });
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
      if (action === 'pair') setPorts(null);
      setResult({
        message: timedOut ? 'The local helper took too long to respond.' : 'Could not reach the helper. Keep it running, open VIBRAWISK in desktop Chrome or Edge, and allow loopback network access if prompted.',
        error: true,
      });
    } finally {
      setOperation(null);
    }
  }

  return <>
    <button type="button" className="button firmware-open" onClick={() => dialog.current?.showModal()}>
      <CodeXml size={18} /> Firmware
    </button>
    <dialog className="firmware-dialog panel" ref={dialog} aria-labelledby="firmware-heading"
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <header className="panel-heading">
        <div><h2 id="firmware-heading">Arduino firmware</h2><p>Edit, compile, and upload a sketch to your Arduino Uno.</p></div>
        <button className="icon-button" type="button" aria-label="Close firmware editor" disabled={busy}
          onClick={() => dialog.current?.close()}><X size={18} /></button>
      </header>
      <div className="firmware-grid">
        <div className="sketch-column">
          <div className="sketch-heading"><label htmlFor="arduino-sketch">Arduino sketch</label>
            <label className="button sketch-file"><input type="file" accept=".ino,.txt" onChange={openSketch} disabled={busy} /> Open .ino</label>
          </div>
          <textarea id="arduino-sketch" value={source} onChange={event => updateSource(event.target.value)}
            readOnly={busy} spellCheck={false} autoCapitalize="off" autoCorrect="off" />
        </div>
        <div className="helper-column">
          <h3>Local firmware helper</h3>
          <details open={ports === null ? undefined : false}>
            <summary>First-time setup</summary>
            <ol>
              <li>Install <a href="https://nodejs.org/" target="_blank" rel="noreferrer">Node.js</a> and <a href="https://arduino.github.io/arduino-cli/latest/installation/" target="_blank" rel="noreferrer">Arduino CLI</a>.</li>
              <li>Run <code>arduino-cli core update-index</code> and <code>arduino-cli core install arduino:avr</code>.</li>
              <li><a className="helper-download" href="/firmware-helper.mjs" download><Download size={15} /> Download the helper</a>. In its folder, run <code>node firmware-helper.mjs</code>.</li>
            </ol>
          </details>
          <a href={helperUrl} target="_blank" rel="noreferrer">Open the local pairing page</a>
          <label htmlFor="firmware-token">Pairing code</label>
          <div className="firmware-actions">
            <input id="firmware-token" type="password" autoComplete="off" value={token} disabled={busy}
              onChange={event => { setToken(event.target.value); setPorts(null); setPort(''); }} />
            <button className="button" type="button" disabled={busy || !token.trim()}
              onClick={() => void run('pair')}>{ports ? 'Refresh' : 'Pair helper'}</button>
          </div>
          <label htmlFor="firmware-port">Arduino port</label>
          <div className="select-control">
            <select id="firmware-port" value={port} disabled={busy || !ports?.length} onChange={event => setPort(event.target.value)}>
              <option value="">Choose a serial port</option>
              {ports?.map(item => <option key={item.address} value={item.address}>{item.address} · {item.label}</option>)}
            </select><ChevronDown size={16} />
          </div>
          <div className="firmware-actions">
            <button className="button" type="button" disabled={busy || ports === null} onClick={() => void run('compile')}>Compile</button>
            <button className="button connect-button" type="button" disabled={busy || !port} onClick={() => void run('upload')}><Play size={16} /> Upload &amp; run</button>
          </div>
          <p className="firmware-hint">{monitoring ? 'Uploading releases the monitor’s port and stops the current recording.' : 'Uploading replaces the sketch on the selected Uno.'}</p>
        </div>
      </div>
      {operation && <p className="firmware-result" role="status">{operation === 'pair' ? 'Connecting to the helper…' : operation === 'compile' ? 'Compiling sketch…' : 'Compiling and uploading…'}</p>}
      {result && <div className={'firmware-result' + (result.error ? ' firmware-error' : '')} role={result.error ? 'alert' : 'status'}>
        <p>{result.message}</p>
        {result.log && <details><summary>Arduino CLI output</summary><pre>{result.log}</pre></details>}
      </div>}
    </dialog>
  </>;
}
