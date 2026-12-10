import { useEffect, useRef } from 'react';
import { Activity } from 'lucide-react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { clockTime } from '../lib/format';
import type { SensorChannel } from '../lib/session';
import type { SensorReading } from '../lib/sensor';

const axisFont = '600 13px "Source Sans 3 Variable", sans-serif';
export const windows = [10, 30, 60] as const;
export type WindowSize = typeof windows[number];

export interface FrozenPlot {
  readings: SensorReading[];
  end: number;
}

interface ChartOptions {
  seconds: WindowSize;
  autoscale: boolean;
  frozen: FrozenPlot | null;
}

function LegendItem({ name, tone }: { name: string; tone: string }) {
  return <span className="chart-key"><i className={tone} />{name}</span>;
}

function makePlot(host: HTMLDivElement, timeline: boolean, tooltip: HTMLDivElement, height: number) {
  const style = getComputedStyle(host);
  const palette = (key: string) => style.getPropertyValue('--chart-' + key).trim();
  const axis = {
    stroke: palette('axis'), font: axisFont,
    grid: { stroke: palette('grid'), width: 1 }, ticks: { show: false }, gap: 8,
  };
  const xAxis: uPlot.Axis = {
    ...axis, size: 25, space: 60,
    values: (plot, values) => values.map(value => {
      const offset = Math.max(0, Math.round((plot.scales.x.max ?? 0) - value));
      return offset ? `−${offset}s` : 'Now';
    }),
  };
  const yAxis: uPlot.Axis = {
    ...axis, size: 49, space: timeline ? 17 : 30,
    ...(timeline ? { splits: () => [0, 50, 100], values: (_plot, values) => values.map(value => `${value}%`) } : {}),
  };
  const chart = new uPlot({
    width: Math.max(host.clientWidth, 120), height,
    padding: [8, 16, 0, 0],
    legend: { show: false },
    cursor: { drag: { x: false, y: false, setScale: false }, points: { size: 5 } },
    scales: { x: { time: false }, y: { auto: false }, detection: { auto: false, range: [0, 5] } },
    axes: [xAxis, yAxis],
    series: timeline ? [
      {},
      { label: 'Intensity', stroke: palette('peak'), width: 1.6, fill: palette('fill'), points: { show: false } },
      {
        label: 'Detection', scale: 'detection', stroke: palette('detection'), width: 1.5,
        fill: palette('event-fill'), paths: uPlot.paths.stepped?.({ align: 1 }), points: { show: false },
      },
    ] : [
      {},
      { label: 'Peak', stroke: palette('peak'), width: 1.8, fill: palette('fill'), points: { show: false } },
      { label: 'RMS', stroke: palette('rms'), width: 1.55, points: { show: false } },
      { label: 'Smoothed RMS', stroke: palette('smooth'), width: 1.55, points: { show: false } },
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
  return { chart, height };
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

export function SignalChart({ channel, clock, options, theme, waiting }: {
  channel: SensorChannel;
  clock: SensorChannel;
  options: ChartOptions;
  theme: 'dark' | 'light';
  waiting: string;
}) {
  const amplitudeHost = useRef<HTMLDivElement>(null);
  const timelineHost = useRef<HTMLDivElement>(null);
  const amplitudeTip = useRef<HTMLDivElement>(null);
  const timelineTip = useRef<HTMLDivElement>(null);
  const controls = useRef(options);
  const redraw = useRef<(() => void) | null>(null);
  useEffect(() => {
    controls.current = options;
    redraw.current?.();
  }, [options.seconds, options.autoscale, options.frozen]);

  useEffect(() => {
    const amplitude = amplitudeHost.current!;
    const timeline = timelineHost.current!;
    const first = makePlot(amplitude, false, amplitudeTip.current!, channel.id === 'combined' ? 186 : 157);
    const second = makePlot(timeline, true, timelineTip.current!, 72);
    const observer = new ResizeObserver(() => {
      first.chart.setSize({ width: Math.max(120, amplitude.clientWidth), height: first.height });
      second.chart.setSize({ width: Math.max(120, timeline.clientWidth), height: second.height });
    });
    observer.observe(amplitude);
    observer.observe(timeline);

    let lastHistory: SensorReading[] | undefined;
    let lastReading: SensorReading | undefined;
    let lastTime: number | undefined;
    let lastSeconds: number | undefined;
    let lastAutoscale: boolean | undefined;
    redraw.current = () => {
      const { frozen, seconds: windowSize, autoscale: fit } = controls.current;
      const history = frozen?.readings ?? channel.history;
      const latest = history.at(-1);
      const time = frozen?.end ?? clock.latest?.timestamp;
      if (history === lastHistory && latest === lastReading && time === lastTime && lastSeconds === windowSize && lastAutoscale === fit) return;
      lastHistory = history;
      lastReading = latest;
      lastTime = time;
      lastSeconds = windowSize;
      lastAutoscale = fit;

      const end = (time ?? latest?.timestamp ?? Date.now()) / 1000;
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
    const timer = window.setInterval(() => redraw.current?.(), 180);
    void document.fonts?.ready.then(() => {
      if (observerActive) {
        first.chart.redraw();
        second.chart.redraw();
      }
    });
    let observerActive = true;
    return () => {
      observerActive = false;
      window.clearInterval(timer);
      redraw.current = null;
      observer.disconnect();
      first.chart.destroy();
      second.chart.destroy();
    };
  }, [channel, clock, theme]);

  const shownEmpty = (options.frozen?.readings ?? channel.history).length === 0;
  const label = channel.id === 'combined' ? 'Combined signal' : 'Sensor ' + channel.id;

  return <div className="signal-plots">
    <div className="plot-block">
      <div className="plot-labels"><span className="axis-label">Amplitude <span>· ADC counts</span></span><div className="plot-legend">
        <LegendItem name="Peak" tone="trace-peak" /><LegendItem name="RMS" tone="trace-rms" /><LegendItem name="Smoothed RMS" tone="trace-smooth" />
      </div></div>
      <div className="plot-frame">
        <div className="plot-host" ref={amplitudeHost} role="img" aria-label={label + ' amplitude over time'} />
        <div className="plot-tooltip" ref={amplitudeTip} hidden />
        {shownEmpty && <div className="plot-empty">
          <Activity size={20} /><strong>{options.frozen ? 'Charts paused' : waiting}</strong>
        </div>}
      </div>
    </div>
    <div className="plot-block timeline-block">
      <div className="plot-labels"><span className="axis-label">Intensity and detection</span><div className="plot-legend">
        <LegendItem name="Intensity" tone="trace-peak" /><LegendItem name="Detected" tone="trace-detection" />
      </div></div>
      <div className="plot-frame">
        <div className="plot-host" ref={timelineHost} role="img" aria-label={label + ' intensity and detection over time'} />
        <div className="plot-tooltip" ref={timelineTip} hidden />
      </div>
    </div>
  </div>;
}
