import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Crosshair, Download, Gauge, RotateCcw, Waves } from 'lucide-react';
import { type SensorSession } from '../lib/session';
import { sandboxPacket } from '../lib/labScenarios';
import {
  leftResponseWeight, measureSpatial, minimumSignal, noiseCorrect, referenceFor, regions, rightResponseWeight, SpatialEngine, spatialResetEvent, spatialStorageKey, spatialTrialResults, validateRegions,
  type Pair, type Region, type SpatialProfile, type SpatialResult, type SpatialState,
} from '../lib/spatial';
import './SpatialLab.css';

const states: Record<SpatialState, string> = {
  idle: 'Idle', weak: 'Insufficient dual signal', waiting: 'Waiting for measurements', uncertain: 'Uncertain',
  calibration: 'Calibration required', 'strong-left': 'Strong left dominance', left: 'Left dominance',
  balanced: 'Balanced response', right: 'Right dominance', 'strong-right': 'Strong right dominance',
};

const examples = [
  { label: 'Left', values: [24, 10] }, { label: 'Balanced', values: [10.7, 10.2] },
  { label: 'Right', values: [10, 24] }, { label: 'Weak', values: [18, 0.2] }, { label: 'Ambiguous', values: [4, 26] },
] as const;

const captions = ['Left', 'Center', 'Right'] as const;
type Target = 'noise' | 'reference-left' | 'reference-right' | Region;
interface Capture { target: Target; start: number; end: number; generation: number; format: NonNullable<SpatialProfile['format']> }

function readProfile(): SpatialProfile | null {
  try {
    const value: SpatialProfile = JSON.parse(localStorage.getItem(spatialStorageKey) ?? 'null');
    if (!value || !['raw', 'standard'].includes(value.format) || !value.noise?.rms?.every(Number.isFinite)
      || !value.noise?.variability?.every(Number.isFinite) || !value.sensitivity?.every(Array.isArray)
      || !regions.every(region => Array.isArray(value.trials?.[region]))) return null;
    return value;
  } catch { return null; }
}

const initialTrials = (): SpatialProfile['trials'] => ({ left: [], center: [], right: [] });
const formatted = (reading: number | undefined, digits = 2) => reading === undefined ? '—' : reading.toFixed(digits);

function unstableExample(inputs: Pair, reference: Pair) {
  const engine = new SpatialEngine();
  const samples = Array.from({ length: 9 }, (_, index) => index * 100);
  for (const at of samples) {
    const [left, right] = sandboxPacket(at);
    const [rms1, rms2] = at < 400 ? [inputs[1], inputs[0]] : inputs;
    engine.observe([{ ...left, rms: rms1 }, { ...right!, rms: rms2 }], at);
  }
  const trials = [reference, reference, reference];
  return engine.view(800, { format: 'standard', noise: { rms: [0, 0], variability: [0, 0] }, sensitivity: [trials, trials], trials: initialTrials() }, 0);
}

function saveProfile(profile: SpatialProfile | null) {
  try {
    if (profile) localStorage.setItem(spatialStorageKey, JSON.stringify(profile));
    else localStorage.removeItem(spatialStorageKey);
  } catch {
    // An in-memory profile remains available when browser storage is blocked.
  }
}

export function SpatialLab({ session, simulated, shown, temporal }: {
  session: SensorSession; simulated: boolean; shown: boolean; temporal: string;
}) {
  const [profile, setProfile] = useState(readProfile);
  const [confirmed, setConfirmed] = useState<number | null>(null);
  const [trial, setTrial] = useState<{ at: number; generation: number } | null>(null);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [message, setMessage] = useState('');
  const [inputs, setInputs] = useState<Pair>(examples[0].values);
  const [reference, setReference] = useState<Pair>([10, 10]);
  const [ambiguous, setAmbiguous] = useState(false);
  const [history, setHistory] = useState<{ time: number; state: SpatialState; region: Region | null; index: number }[]>([]);
  const lastEvent = useRef('');
  const engine = session.spatial;
  const now = performance.now();
  const latest = engine.latest;
  const hardware = !simulated && session.source === 'serial' && session.status === 'receiving';
  const connected = hardware && !!latest && now - latest.at <= 300;
  const confirmedProfile = profile && confirmed !== null && confirmed === session.start && engine.format === profile.format ? profile : null;
  const activeTrial = trial && trial.generation === engine.generation && connected ? trial.at : null;
  const trialResults = useMemo(() => profile ? spatialTrialResults(profile) : null, [profile]);
  const assessment = trialResults ? validateRegions(trialResults) : null;
  const noise = confirmedProfile?.noise;
  const calibrationReference = confirmedProfile && referenceFor(confirmedProfile);
  const rms = simulated ? inputs : connected ? latest?.rms : undefined;
  const synthetic = measureSpatial(inputs, [0, 0], reference, [1, 1]);
  const observed = engine.view(now, confirmedProfile, activeTrial);
  const reading: SpatialResult = simulated ? ambiguous ? unstableExample(inputs, reference) : synthetic
    : observed;
  const hasBalance = reading.stable && reading.index !== null;
  const normalized = simulated || (activeTrial !== null && calibrationReference && reading.state !== 'waiting' && reading.state !== 'calibration' && (reading.stable || reading.index !== null));
  const corrected = normalized ? reading.corrected : rms && noise ? noiseCorrect(rms, noise.rms) : undefined;
  const position = ((reading.index ?? 0) + 1) * 50;
  const validated = !simulated && assessment?.status === 'validated' && !!confirmedProfile;
  const unresolvedRegion = !simulated && !!confirmedProfile && hasBalance && assessment?.status !== 'collecting' && !reading.region;
  const heading = reading.region ? captions[regions.indexOf(reading.region)] + ' source estimate' : validated && hasBalance ? 'Source uncertain' : hasBalance
    ? reading.state === 'balanced' ? 'Hold · balanced response' : reading.state.includes('left') ? 'Orient left' : 'Orient right'
    : 'Hold · no stable response';

  useEffect(() => {
    function invalidate() {
      setProfile(null);
      setConfirmed(null);
      setTrial(null);
      setCapture(null);
      setHistory([]);
      lastEvent.current = '';
      setMessage('Start a fresh calibration for the current rig.');
    }
    window.addEventListener(spatialResetEvent, invalidate);
    return () => window.removeEventListener(spatialResetEvent, invalidate);
  }, []);

  useEffect(() => {
    if (shown && !simulated) return;
    setCapture(null);
    setTrial(null);
  }, [shown, simulated]);

  useEffect(() => {
    if (trial && (!connected || trial.generation !== engine.generation)) setTrial(null);
    if (!capture) return;
    if (!connected || capture.generation !== engine.generation || engine.format !== capture.format) {
      setCapture(null);
      setMessage('Capture stopped because the measurement stream changed. Try again with both sensors connected.');
      return;
    }
    if (now < capture.end) return;
    setCapture(null);
    const sample = engine.capture(capture.start, capture.end);
    if (!sample || sample.contact || (capture.target === 'noise' && Math.max(...sample.variability) > Math.max(0.5, ...sample.rms) * 0.5)) {
      setMessage('Capture rejected. Keep the signal continuous and avoid touching the whiskers.');
      return;
    }
    if (capture.target === 'noise') {
      const next: SpatialProfile = { format: capture.format, noise: { rms: sample.rms, variability: sample.variability }, sensitivity: [[], []], trials: initialTrials() };
      setProfile(next);
      setConfirmed(session.start);
      saveProfile(next);
      setMessage('Idle noise saved. Capture three comparable reference trials per whisker.');
      return;
    }
    if (!confirmedProfile) return;
    const next = { ...confirmedProfile };
    const minimum = minimumSignal(next.noise);
    if (capture.target === 'reference-left' || capture.target === 'reference-right') {
      const index = capture.target === 'reference-left' ? 0 : 1;
      if (noiseCorrect(sample.rms, next.noise.rms)[index] < minimum[index]) {
        setMessage('Reference rejected because it was too close to background noise.');
        return;
      }
      const sensitivity: SpatialProfile['sensitivity'] = [[...next.sensitivity[0]], [...next.sensitivity[1]]];
      sensitivity[index].push(sample.rms);
      next.sensitivity = sensitivity;
      next.trials = initialTrials();
      setMessage('Reference trial saved.');
    } else {
      const references = referenceFor(next);
      if (!references) return;
      const result = measureSpatial(sample.rms, next.noise.rms, references, minimum);
      if (result.index === null) { setMessage('Trial rejected because both whiskers need a usable response.'); return; }
      const zone = capture.target;
      next.trials = { ...next.trials, [zone]: [...next.trials[zone], { rms: sample.rms, measuredAt: Date.now() }] };
      setMessage('Labelled trial saved.');
    }
    setProfile(next);
    saveProfile(next);
  }, [capture, now, connected, engine, session.start, confirmedProfile, trial]);

  useEffect(() => {
    if (!shown || simulated || !hasBalance || reading.index === null) {
      lastEvent.current = '';
      return;
    }
    const key = reading.state + '|' + reading.region;
    if (lastEvent.current === key) return;
    lastEvent.current = key;
    const event = { time: Date.now(), state: reading.state, index: reading.index, region: reading.region };
    setHistory(previous => [event, ...previous].slice(0, 12));
  }, [shown, simulated, hasBalance, reading.index, reading.state, reading.region]);

  function startCapture(target: Target) {
    if (!connected || !engine.format || capture) return;
    const start = performance.now();
    setTrial(null);
    setMessage('');
    setCapture({ target, start, end: start + (target === 'noise' ? 10_000 : 1500), format: engine.format, generation: engine.generation });
  }

  function selectExample(index: number) { setInputs(examples[index].values); setReference([10, 10]); setAmbiguous(index === 4); }

  function exportProfile() {
    const file = URL.createObjectURL(new Blob([JSON.stringify({
      profile: profile && { ...profile, trials: trialResults }, leftResponseWeight, rightResponseWeight, validation: assessment,
    }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = file;
    link.download = 'vibrawisk-spatial-calibration.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(file), 1000);
  }

  return <section className="spatial-lab" hidden={!shown} aria-label="Remote spatial sensing">
    <div className="spatial-compare panel">
      <div><span>Activation order</span><strong>{temporal}</strong></div>
      <div><span>Differential spatial response</span><strong>{states[reading.state]}</strong></div>
      <span className="spatial-source">{simulated ? 'Simulated data' : connected ? 'Live RMS' : 'Waiting for live USB'}</span>
    </div>

    <div className="spatial-workspace">
      <section className="lab-field spatial-field" aria-labelledby="spatial-field-title">
        <header className="lab-field-header"><div><p className="lab-label"><Crosshair size={15} /> Relative response field</p><h2 id="spatial-field-title">Remote Current Tracker</h2></div><span className="lab-field-scale">VIRTUAL</span></header>
        <div className="spatial-tracker" data-direction={heading.includes('left') || reading.region === 'left' ? 'left' : heading.includes('right') || reading.region === 'right' ? 'right' : 'hold'}>
          <span className="spatial-node">S1</span><div className="spatial-craft" aria-hidden="true"><Waves size={36} /></div><span className="spatial-node">S2</span>
        </div>
        <div className="spatial-axis">
          <div aria-label="Differential response index" className="spatial-axis-track">
            {hasBalance && <i style={{ left: position + '%' }} />}
          </div>
          <div><span>−1 · Left response</span><span>0 · Balanced</span><span>+1 · Right response</span></div>
        </div>
        <footer className="lab-field-legend"><span><i />{heading}</span><span>Virtual orientation</span></footer>
      </section>
      <section className="panel spatial-score">
        <p className="lab-label"><Gauge size={15} /> Differential Spatial Index</p>
        <output className="spatial-number">{hasBalance ? (reading.index! > 0 ? '+' : '') + reading.index!.toFixed(3) : '—'}</output>
        <h2 aria-live="polite">{states[reading.state]}</h2>
        <p>{simulated ? ambiguous ? 'The changing responses do not agree across rolling windows.' : 'Zero background noise in sandbox.'
          : !connected ? 'Connect both whiskers and wait for continuous data.'
          : !confirmedProfile || !calibrationReference ? 'Calibrate idle noise and sensor sensitivity to begin.'
          : activeTrial === null ? 'Start a controlled airflow trial to evaluate the response.'
          : reading.state === 'uncertain' ? 'The response is changing or contact was detected.'
          : '500 ms RMS window · three consistent readings for a verdict.'}</p>
        <dl><dt>Source region</dt><dd>{reading.region ? captions[regions.indexOf(reading.region)] : unresolvedRegion ? 'Uncertain' : '—'}</dd>
          <dt>RMS stream</dt><dd>{simulated ? 'Synthetic' : engine.format === 'raw' ? 'Raw RMS' : engine.format === 'standard' ? 'Standard RMS' : '—'}</dd></dl>
      </section>
    </div>

    <div className="spatial-readouts">
      {([0, 1] as const).map(i => <section className="panel spatial-reading" key={i}><h3>Sensor {i + 1} <span>· A{i}</span></h3>
        <dl><div><dt>Latest RMS</dt><dd>{formatted(rms?.[i])} <small>ADC</small></dd></div>
          <div><dt>Noise-corrected RMS</dt><dd>{formatted(corrected?.[i])} <small>ADC</small></dd></div>
          <div><dt>Weighted response · {i === 0 ? leftResponseWeight : rightResponseWeight}×</dt><dd>{normalized ? formatted(reading.response[i]) : '—'}</dd></div></dl>
      </section>)}
    </div>

    {simulated ? <section className="panel spatial-controls"><h2>Sandbox signals</h2>
      <div className="spatial-actions">{examples.map(({ label }, i) => <button className="button" type="button" key={label} onClick={() => selectExample(i)}>{label}</button>)}</div>
      <div className="spatial-sliders">{([0, 1] as const).flatMap(i => [
        <label key={'rms' + i}>S{i + 1} RMS <strong>{inputs[i]} ADC</strong><input type="range" min="0" max="50" step="0.1" value={inputs[i]}
          onChange={event => { const value = Number(event.currentTarget.value); setInputs(i === 0 ? [value, inputs[1]] : [inputs[0], value]); setAmbiguous(false); }} /></label>,
        <label key={'ref' + i}>S{i + 1} reference <strong>{reference[i]} ADC</strong><input type="range" min="1" max="30" step="0.5" value={reference[i]}
          onChange={event => { const value = Number(event.currentTarget.value); setReference(i === 0 ? [value, reference[1]] : [reference[0], value]); setAmbiguous(false); }} /></label>,
      ])}</div>
    </section> : <div className="spatial-live">
      <section className="panel spatial-controls"><h2>Calibration wizard</h2>
        <p>Keep the same firmware scaling, sensor spacing, and whisker orientation throughout calibration.</p>
        {profile && !confirmedProfile && <div className="spatial-actions">
          <button className="button" type="button" disabled={!connected || engine.format !== profile.format} onClick={() => { setConfirmed(session.start); setMessage('Saved calibration is active for this connection.'); }}>Use saved calibration with this rig</button>
          {connected && engine.format !== profile.format && <span>RMS stream changed. Capture a new idle baseline.</span>}
        </div>}
        <ol className="spatial-steps">
          <li><div><strong>1. Idle noise</strong><p>Leave both whiskers untouched for 10 seconds.</p>
            {confirmedProfile && <small>Noise S1 {formatted(profile?.noise.rms[0])} · S2 {formatted(profile?.noise.rms[1])} ADC</small>}</div>
            <button className="button" type="button" onClick={() => startCapture('noise')} disabled={!connected || !!capture}>Capture idle</button></li>
          <li><div><strong>2. Sensor sensitivity</strong><p>Use comparable airflow at each whisker. Sustain it while capturing.</p></div>
            <div className="spatial-actions">
              <button className="button" type="button" disabled={!connected || !confirmedProfile || !!capture || confirmedProfile.sensitivity[0].length >= 3}
                onClick={() => startCapture('reference-left')}>S1 · {confirmedProfile?.sensitivity[0].length ?? 0}/3</button>
              <button className="button" type="button" disabled={!connected || !confirmedProfile || !!capture || confirmedProfile.sensitivity[1].length >= 3}
                onClick={() => startCapture('reference-right')}>S2 · {confirmedProfile?.sensitivity[1].length ?? 0}/3</button>
            </div></li>
          <li><div><strong>3. Labelled airflow locations</strong><p>Hold airflow at a fixed position. The last four trials per location validate the first six.</p>
            {assessment?.status === 'validated' && <small>{assessment.matched} of {assessment.total} reserved trials matched. Region estimates enabled inside the validated ranges.</small>}
            {assessment?.status === 'overlap' && <small>Trials did not establish separated regions. The lab can still show response balance.</small>}</div>
            <div className="spatial-actions">{regions.map((zone, i) => <button className="button" type="button" key={zone}
              disabled={!connected || !calibrationReference || !!capture || (confirmedProfile?.trials[zone].length ?? 0) >= 10}
              onClick={() => startCapture(zone)}>{captions[i]} · {confirmedProfile?.trials[zone].length ?? 0}/10</button>)}</div></li>
        </ol>
        {capture && <div role="status" className="spatial-progress"><progress max={capture.end - capture.start} value={Math.max(0, now - capture.start)} /> Capturing · {Math.max(0, Math.ceil((capture.end - now) / 1000))} s</div>}
        {message && <p className="spatial-message" role="status">{message}</p>}
        <div className="spatial-actions">
          <button className="button" type="button" disabled={!profile || !!capture} onClick={exportProfile}><Download size={15} /> Export calibration</button>
          <button className="button" type="button" disabled={!profile || !!capture} onClick={() => { saveProfile(null); window.dispatchEvent(new Event(spatialResetEvent)); }}><RotateCcw size={15} /> Reset for changed rig</button>
        </div>
      </section>
      <section className="panel spatial-controls"><h2>Controlled airflow test</h2>
        <p>Keep both whiskers still, then blow from a fixed position without touching them. Try left, right, then center.</p>
        <button className={activeTrial === null ? 'button connect-button' : 'button'} type="button" disabled={!connected || !calibrationReference || !!capture}
          onClick={() => setTrial(activeTrial === null ? { at: performance.now(), generation: engine.generation } : null)}>
          {activeTrial === null ? 'Start airflow test' : 'End airflow test'}
        </button>
        <h3>Spatial event history</h3>
        <ul className="spatial-history">{history.length ? history.slice(0, 5).map((event, i) => <li key={event.time + '-' + i}>
          <span>{states[event.state]}{event.region ? ' · ' + event.region : ''}</span><strong>{event.index.toFixed(3)}</strong>
        </li>) : <li>Stable live readings appear here.</li>}</ul>
      </section>
    </div>}
    <p className="lab-footnote">DSI measures relative response. Source estimates apply to the calibrated rig and trial conditions. Strong airflow and contact can produce similar vibration amplitudes.</p>
  </section>;
}
