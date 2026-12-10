import { classLabels, estimateClass, type ActiveClass } from '../lib/classification';
import { sensors, type SensorId } from '../lib/sensor';
import type { SensorSession } from '../lib/session';

function sensorVerdict(session: SensorSession, id: SensorId) {
  const reading = session.liveReading(id);
  const event = session.channels[id].events[0];
  const live = reading?.detected ?? false;
  const last = event && event.end !== null && !event.interrupted ? event : undefined;
  const reported = live ? reading?.classification || event?.firmwareClass : reading?.lastClassification || last?.firmwareClass;
  const peak = live ? event?.maximumPeak ?? reading?.peak : last?.maximumPeak;
  const code: ActiveClass | undefined = reading ? (reported || (peak === undefined ? undefined : estimateClass(id, peak))) : undefined;
  return { id, reading, live, code, reported: Boolean(reported), ended: last?.end ?? null };
}

export function VerdictPanel({ session, now }: { session: SensorSession; now: number }) {
  const primary = sensorVerdict(session, 1);
  const channels = [primary, sensorVerdict(session, 2)];
  const recent = primary.ended !== null && now - primary.ended < 3500;
  const verdict = primary.live || recent ? primary.code : undefined;
  const hasData = Boolean(primary.reading);
  const status = session.status;
  const headline = verdict ? classLabels[verdict] : hasData ? 'Idle'
    : status === 'calibrating' ? 'Calibrating' : status === 'stale' ? 'Waiting for signal' : 'Connect Arduino';
  const origin = session.source === 'demo' ? 'Simulation' : primary.reported ? 'Arduino classification' : 'Estimated from peak';

  return <section id="verdict" className="panel verdict-panel" data-code={verdict ?? 0} aria-labelledby="verdict-title">
    <div className="verdict-main" role="status" aria-atomic="true">
      <p className="verdict-kicker">{verdict ? primary.live ? 'Live verdict' : 'Last detected' : 'Sensor verdict'}</p>
      <h2 id="verdict-title">{headline}</h2>
      <p className="verdict-note">{verdict ? 'Sensor 1 · ' + origin : hasData ? 'Waiting for a disturbance'
        : status === 'calibrating' ? 'Keep both piezos still during startup.' : 'Connect the Uno to see live classification.'}</p>
    </div>
    <div className="verdict-channels">
      {channels.map((channel, index) => <div className="verdict-channel" key={channel.id}>
        <p>Sensor {channel.id} <span>{sensors[index].pin}</span></p>
        <strong>{channel.reading ? channel.live && channel.code ? classLabels[channel.code] : 'Idle' : 'No signal'}</strong>
        {channel.reading && !channel.live && channel.code && <small>Last: {classLabels[channel.code]}</small>}
      </div>)}
    </div>
  </section>;
}
