import { useEffect, useRef, useState } from 'react';
import { Activity, Maximize, Pause, Play, RotateCcw } from 'lucide-react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { clockTime } from '../lib/format';
import type { SensorChannel } from '../lib/session';
import type { SensorReading } from '../lib/sensor';

const colors = { peak: '#53e5e7', rms: '#a59af9', smooth: '#63a8ff', intensity: '#53e5e7', detection: '#ffb76e' };
const axisFont = '11px IBM Plex Mono, monospace';
const windows = [10, 30, 60] as const;
type WindowSize = typeof windows[number];

interface ChartControls {
  seconds: WindowSize;
  autoscale: boolean;
  frozen: { readings: SensorReading[]; end: number } | null;
}

function LegendItem({ name, color }: { name: string; color: string }) {
  return <span className="chart-key"><i style={{ backgroundColor: color }} />{name}</span>;
}

function makePlot(host: HTMLDivElement, timeline: boolean, tooltip: HTMLDivElement) {
  const axis = {
    stroke: '#8d9eb6', font: axisFont,
    grid: { stroke: '#203044', width: 1 }, ticks: { show: false }, gap: 8,
  };
  const xAxis: uPlot.Axis = {
    ...axis, size: 25, space: 60,
    values: (plot, values) => values.map(value => {
      const offset = Math.max(0, Math.round((plot.scales.x.max ?? 0) - value));
      return offset ? `−${offset}s` : 'Now';
    }),
  };
  const yAxis: uPlot.Axis = {
    ...axis, size: 43, space: timeline ? 18 : 30,
    ...(timeline ? { splits: () => [0, 50, 100], values: (_plot, values) => values.map(value => `${value}%`) } : {}),
  };
  const size = timeline ? 98 : 246;
  const chart = new uPlot({
    width: Math.max(host.clientWidth, 120), height: size,
    padding: [8, 16, 0, 0],
    legend: { show: false },
    cursor: { drag: { x: false, y: false, setScale: false }, points: { size: 5 } },
    scales: { x: { time: false }, y: { auto: false }, detection: { auto: false, range: [0, 5] } },
    axes: [xAxis, yAxis],
    series: timeline ? [
      {},
      { label: 'Intensity', stroke: colors.intensity, width: 1.6, fill: '#53e5e719', points: { show: false } },
      {
        label: 'Detection', scale: 'detection', stroke: colors.detection, width: 1.5,
        fill: '#ffb76e42', paths: uPlot.paths.stepped?.({ align: 1 }), points: { show: false },
      },
    ] : [
      {},
      { label: 'Peak', stroke: colors.peak, width: 1.7, fill: '#53e5e714', points: { show: false } },
      { label: 'RMS', stroke: colors.rms, width: 1.55, points: { show: false } },
      { label: 'Smoothed RMS', stroke: colors.smooth, width: 1.55, points: { show: false } },
    ],
    hooks: {
      setCursor: [plot => {
        const index = plot.cursor.idx;
        const x = index == null ? null : plot.data[0][index];
        const first = index == null ? null : plot.data[1][index];
        if (index == null || x == null || first == null || (plot.cursor.left ?? -1) < 0) {
          tooltip.hidden = true;
          return;
        }
        const rest = plot.data.slice(2).map(series => series[index]);
        const reading = timeline
          ? `${first.toFixed(1)}% intensity · ${rest[0] ? 'Detected' : 'Idle'}`
          : `Peak ${first.toFixed(2)} · RMS ${rest[0]?.toFixed(2)} · Smooth ${rest[1]?.toFixed(2)}`;
        tooltip.textContent = `${clockTime(x * 1000)}  |  ${reading}`;
        tooltip.hidden = false;
        tooltip.style.left = `${Math.max(0, Math.min(host.clientWidth - tooltip.offsetWidth, (plot.cursor.left ?? 0) + 56))}px`;
      }],
    },
  }, timeline ? [[], [], []] : [[], [], [], []], host);
  return { chart, size };
}

function chartData(history: readonly SensorReading[], min: number, max: number) {
  const x: number[] = [];
  const peak: Array<number | null> = [];
  const rms: Array<number | null> = [];
  const smooth: Array<number | null> = [];
  const intensity: Array<number | null> = [];
  const detection: Array<number | null> = [];
  let largest = 0;

  for (const reading of history) {
    const time = reading.timestamp / 1000;
    if (time < min || time > max) continue;
    const previous = x.at(-1);
    if (previous !== undefined && time < previous) continue;
    if (previous === time) {
      for (const series of [x, peak, rms, smooth, intensity, detection]) series.pop();
    } else if (previous !== undefined && time - previous > 1) {
      x.push((previous + time) / 2);
      for (const series of [peak, rms, smooth, intensity, detection]) series.push(null);
    }
    x.push(time);
    peak.push(reading.peak);
    rms.push(reading.rms);
    smooth.push(reading.smoothRMS);
    intensity.push(reading.intensity);
    detection.push(reading.detected ? 1 : 0);
    largest = Math.max(largest, reading.peak, reading.rms, reading.smoothRMS);
  }
  return { amplitude: [x, peak, rms, smooth] as uPlot.AlignedData,
    timeline: [x, intensity, detection] as uPlot.AlignedData, largest };
}

export function SignalChart({ channel, empty, ready, onClear, onDemo }: {
  channel: SensorChannel;
  empty: boolean;
  ready: boolean;
  onClear: () => void;
  onDemo: () => void;
}) {
  const amplitudeHost = useRef<HTMLDivElement>(null);
  const timelineHost = useRef<HTMLDivElement>(null);
  const amplitudeTip = useRef<HTMLDivElement>(null);
  const timelineTip = useRef<HTMLDivElement>(null);
  const [seconds, setSeconds] = useState<WindowSize>(30);
  const [autoscale, setAutoscale] = useState(true);
  const [paused, setPaused] = useState(false);
  const controls = useRef<ChartControls>({ seconds, autoscale, frozen: null });
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    const amplitude = amplitudeHost.current!;
    const timeline = timelineHost.current!;
    const first = makePlot(amplitude, false, amplitudeTip.current!);
    const second = makePlot(timeline, true, timelineTip.current!);
    const observer = new ResizeObserver(() => {
      first.chart.setSize({ width: Math.max(120, amplitude.clientWidth), height: first.size });
      second.chart.setSize({ width: Math.max(120, timeline.clientWidth), height: second.size });
    });
    observer.observe(amplitude);
    observer.observe(timeline);

    let lastHistory: SensorReading[] | undefined;
    let lastReading: SensorReading | undefined;
    let lastSeconds: number | undefined;
    let lastAutoscale: boolean | undefined;
    redraw.current = () => {
      const { frozen, seconds: windowSize, autoscale: fit } = controls.current;
      const history = frozen?.readings ?? channel.history;
      const latest = history.at(-1);
      if (history === lastHistory && latest === lastReading && lastSeconds === windowSize && lastAutoscale === fit) return;
      lastHistory = history;
      lastReading = latest;
      lastSeconds = windowSize;
      lastAutoscale = fit;

      const end = (frozen?.end ?? latest?.timestamp ?? Date.now()) / 1000;
      const start = end - windowSize;
      const data = chartData(history, start, end);
      // Keep the scale readable for the low-amplitude baseline as well.
      const interval = data.largest < 100 ? 10 : 50;
      const ceiling = fit ? Math.max(20, Math.ceil(data.largest * 1.12 / interval) * interval) : 1023;
      first.chart.batch(() => {
        first.chart.setData(data.amplitude, false);
        first.chart.setScale('x', { min: start, max: end });
        first.chart.setScale('y', { min: 0, max: ceiling });
      });
      second.chart.batch(() => {
        second.chart.setData(data.timeline, false);
        second.chart.setScale('x', { min: start, max: end });
        second.chart.setScale('y', { min: 0, max: 100 });
      });
    };
    redraw.current();
    const timer = window.setInterval(() => redraw.current(), 180);
    return () => {
      window.clearInterval(timer);
      observer.disconnect();
      first.chart.destroy();
      second.chart.destroy();
    };
  }, [channel]);

  function togglePause() {
    controls.current.frozen = paused ? null : {
      readings: [...channel.history], end: channel.history.at(-1)?.timestamp ?? Date.now(),
    };
    setPaused(!paused);
    redraw.current();
  }

  function clear() {
    if (paused) controls.current.frozen = { readings: [], end: Date.now() };
    onClear();
    redraw.current();
  }

  const shownEmpty = paused ? controls.current.frozen?.readings.length === 0 : empty;

  return <section className="panel signal-panel" aria-labelledby="signal-heading">
    <div className="panel-heading signal-heading">
      <div className="heading-with-icon">
        <span className="heading-icon"><Activity size={20} /></span>
        <div><h2 id="signal-heading">Signal monitor</h2><p>Sensor {channel.id} · Windowed vibration measurements</p></div>
      </div>
      <div className="chart-controls">
        <div className="segmented window-control" aria-label="Chart time window">
          {windows.map(value => <button key={value} type="button" aria-pressed={seconds === value} onClick={() => {
            controls.current.seconds = value;
            setSeconds(value);
            redraw.current();
          }}>{value}s</button>)}
        </div>
        <button className="icon-button" type="button" title={paused ? 'Resume graphs' : 'Pause graphs'} aria-label={paused ? 'Resume graphs' : 'Pause graphs'} onClick={togglePause}>
          {paused ? <Play size={17} /> : <Pause size={17} />}
        </button>
        <button className="icon-button" type="button" title="Clear graphs" aria-label="Clear graphs" onClick={clear}><RotateCcw size={16} /></button>
        <button className="icon-button autoscale-button" type="button" title={autoscale ? 'Autoscale on. Switch to fixed ADC scale.' : 'Fixed ADC scale. Enable autoscale.'} aria-label="Autoscale amplitude" aria-pressed={autoscale} onClick={() => {
          controls.current.autoscale = !autoscale;
          setAutoscale(!autoscale);
          redraw.current();
        }}><Maximize size={16} /></button>
      </div>
    </div>
    <div className="plot-block">
      <div className="plot-labels"><span className="axis-label">Amplitude <span>· ADC counts</span></span><div className="plot-legend">
        <LegendItem name="Peak" color={colors.peak} /><LegendItem name="RMS" color={colors.rms} /><LegendItem name="Smoothed RMS" color={colors.smooth} />
      </div></div>
      <div className="plot-frame">
        <div className="plot-host" ref={amplitudeHost} role="img" aria-label="Peak amplitude, RMS and smoothed RMS over time" />
        <div className="plot-tooltip" ref={amplitudeTip} hidden />
        {shownEmpty && <div className="plot-empty">
          <Activity size={25} /><strong>{paused ? 'Graphs paused' : ready ? 'Waiting for a reading' : 'Awaiting sensor data'}</strong>
          {!paused && !ready && <button className="text-button" type="button" onClick={onDemo}>Try simulated demo</button>}
        </div>}
      </div>
    </div>
    <div className="plot-block timeline-block">
      <div className="plot-labels"><span className="axis-label">Intensity &amp; detection</span><div className="plot-legend">
        <LegendItem name="Intensity" color={colors.intensity} /><LegendItem name="Detected" color={colors.detection} />
      </div></div>
      <div className="plot-frame" role="img" aria-label="Relative intensity and disturbance detection timeline">
        <div className="plot-host" ref={timelineHost} />
        <div className="plot-tooltip" ref={timelineTip} hidden />
      </div>
    </div>
    {paused && <p className="pause-notice" role="status"><Pause size={14} /> Graphs paused. Measurements and recording continue.</p>}
  </section>;
}
