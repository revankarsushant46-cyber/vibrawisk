import type { SensorPacket, SensorReading } from './sensor';

type Frame = readonly [at: number, left: number, right: number];

export const scenarios = {
  rightward: { label: 'Left → right', frames: [[100, 24.8, 2], [310, 18, 2], [520, 4, 32.6], [720, 2, 23], [930, 2, 2]] },
  leftward: { label: 'Right → left', frames: [[100, 2, 32.6], [310, 2, 22], [520, 24.8, 4], [720, 17, 2], [930, 2, 2]] },
  both: { label: 'Simultaneous', frames: [[100, 24.8, 32.6], [440, 17, 22], [680, 2, 2]] },
  left: { label: 'Left only', frames: [[100, 24.8, 2], [420, 18, 2], [690, 2, 2]] },
  right: { label: 'Right only', frames: [[100, 2, 32.6], [420, 2, 23], [690, 2, 2]] },
  mixed: { label: 'Mixed signals', frames: [[100, 25, 2], [520, 3, 74], [780, 2, 52], [1050, 2, 2]] },
} satisfies Record<string, { label: string; frames: Frame[] }>;

export type Scenario = keyof typeof scenarios;

export function sandboxPacket(epoch: number, left = 2, right = 2): SensorPacket {
  const reading = (peak: number, threshold: number): SensorReading => ({
    timestamp: epoch, peak, rms: peak * .32, smoothRMS: peak * .25,
    intensity: Math.min(100, peak / 260 * 100), detected: peak > threshold,
  });
  return [reading(left, 5), reading(right, 7)];
}
