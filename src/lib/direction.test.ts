import { describe, expect, it } from 'vitest';
import { classifyLabPeak, DirectionEngine } from './direction';
import { sandboxPacket, scenarios } from './labScenarios';
import { parsePacket } from './sensor';
import { SensorSession } from './session';

describe('lab classification boundaries', () => {
  it.each([
    [1, 5, 0], [1, 5.1, 1], [1, 30, 1], [1, 30.1, 2], [1, 100, 2], [1, 100.1, 3],
    [2, 7, 0], [2, 7.1, 1], [2, 40, 1], [2, 40.1, 2], [2, 150, 2], [2, 150.1, 3],
  ] as const)('sensor %i at %f ADC has class %i', (sensor, peak, code) => {
    expect(classifyLabPeak(sensor, peak)).toBe(code);
  });
});

describe('direction sequences', () => {
  function setup() {
    const engine = new DirectionEngine();
    const send = (time: number, left = 2, right = 2) => engine.observe(sandboxPacket(10_000 + time, left, right), time);
    send(0);
    return { engine, send };
  }

  it.each([
    [24, 2, 2, 32, 'left-to-right'], [2, 32, 24, 2, 'right-to-left'],
    [24, 2, 2, 74, 'uncertain'],
  ] as const)('matches sequential activations without retriggering sustained signals', (a, b, c, d, pattern) => {
    const { engine, send } = setup();
    send(100, a, b);
    expect(engine.view(200).pending?.sensor).toBe(a > b ? 1 : 2);
    send(300);
    send(500, c, d);
    send(600, c, d);
    expect(engine.history).toHaveLength(1);
    expect(engine.view(700).result).toMatchObject({ pattern, delayMs: 400, timing: 'browser' });
    expect(engine.view(3100).result).toBeNull();
  });

  it('marks edges in the same packet or inside the simultaneous window', () => {
    const { engine, send } = setup();
    send(100, 24, 32);
    expect(engine.history[0]).toMatchObject({ pattern: 'simultaneous', delayMs: 0 });
    send(200);
    send(300, 24);
    send(400, 24, 32);
    expect(engine.history[0]).toMatchObject({ pattern: 'simultaneous', delayMs: 100 });
    expect(engine.history).toHaveLength(2);
  });

  it('expires a pending edge and uses a newer edge from the same sensor', () => {
    const { engine, send } = setup();
    send(100, 24);
    expect(engine.view(1601).pending).toBeNull();
    send(1800, 2, 32);
    expect(engine.history).toEqual([]);
    send(1900);
    send(2000, 2, 32);
    send(2300, 20, 2);
    expect(engine.history[0]).toMatchObject({ pattern: 'right-to-left', delayMs: 300 });
  });

  it('baselines the first connected packet and clears pending data after a gap', () => {
    const engine = new DirectionEngine();
    engine.observe(sandboxPacket(0, 24, 32), 0);
    expect(engine.history).toEqual([]);
    engine.observe(sandboxPacket(100), 100);
    engine.observe(sandboxPacket(220, 24), 220);
    expect(engine.view(225).pending?.sensor).toBe(1);
    expect(engine.view(3300).pending).toBeNull();
    engine.observe(sandboxPacket(3300, 2, 32), 3300);
    expect(engine.history).toEqual([]);
    expect(engine.view(3400).pending).toBeNull();
  });

  it('uses Arduino Time and resets timing when the board clock goes backwards', () => {
    const idle = 'Peak1:2 RMS1:0 SmoothRMS1:0 Intensity1:0 Detection1:0 Peak2:2 RMS2:0 SmoothRMS2:0 Intensity2:0 Detection2:0';
    const left = idle.replace('Peak1:2', 'Peak1:24').replace('Detection1:0', 'Detection1:100');
    const right = idle.replace('Peak2:2', 'Peak2:32').replace('Detection2:0', 'Detection2:100');
    const engine = new DirectionEngine();
    const send = (line: string, at: number, received: number) => engine.observe(parsePacket(line + ' Time:' + at, 10_000 + received)!, received);
    send(idle, 1000, 0);
    send(left, 1100, 10);
    send(right, 1520, 20);
    expect(engine.history[0]).toMatchObject({ pattern: 'left-to-right', delayMs: 420, timing: 'arduino' });
    send(idle, 1600, 30);
    send(left, 1700, 40);
    send(right, 90, 50);
    expect(engine.history).toHaveLength(1);
    expect(engine.view(50).pending).toBeNull();
  });

  it('clears live direction on watchdog timeout and starts fresh on reconnect', () => {
    const session = new SensorSession();
    session.begin('serial', 10_000);
    session.receive(sandboxPacket(10_100), 100);
    session.receive(sandboxPacket(10_200, 24), 200);
    session.receive(sandboxPacket(10_600, 2, 32), 600);
    expect(session.direction.history).toHaveLength(1);
    session.checkSignal(13_600);
    expect(session.status).toBe('stale');
    expect(session.direction.view(3600).result).toBeNull();
    session.begin('serial', 14_000);
    expect(session.direction.history).toEqual([]);
  });

  it('shares processing with the sandbox and keeps it separate from hardware', () => {
    const simulated = new SensorSession(true);
    const hardware = new SensorSession();
    simulated.begin('demo', 20_000);
    hardware.begin('serial', 20_000);
    simulated.receive(sandboxPacket(20_000), 0);
    for (const [at, left, right] of scenarios.rightward.frames) simulated.receive(sandboxPacket(20_000 + at, left, right), at);
    expect(simulated.direction.history[0]).toMatchObject({ pattern: 'left-to-right', delayMs: 420, timing: 'sandbox' });
    expect(hardware.direction.history).toEqual([]);
    expect(hardware.channels[1].history).toEqual([]);
  });
});
