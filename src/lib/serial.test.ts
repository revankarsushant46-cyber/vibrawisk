import { afterEach, expect, it, vi } from 'vitest';
import { ArduinoSerial } from './serial';

afterEach(() => vi.unstubAllGlobals());

function mockPort(line: string) {
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(line + '\n'));
    },
  });
  return { readable, open: vi.fn(async () => {}), close: vi.fn(async () => {}) };
}

it('opens whichever local port the visitor selects, with no device filter', async () => {
  const first = mockPort('Peak:20\tRMS:4\tSmoothRMS:2\tIntensity:5\tDetection:0');
  const second = mockPort('Peak1:40\tRMS1:4\tSmoothRMS1:2\tIntensity1:5\tDetection1:100\tPeak2:5\tRMS2:0\tSmoothRMS2:0\tIntensity2:0\tDetection2:0');
  const requestPort = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('navigator', { serial: { requestPort } });

  const serial = new ArduinoSerial();
  const callbacks = { onOpen: vi.fn(), onPacket: vi.fn(), onClose: vi.fn() };
  await serial.connect(115200, callbacks);
  await vi.waitFor(() => expect(callbacks.onPacket).toHaveBeenCalledWith([expect.objectContaining({ peak: 20 })]));
  await serial.disconnect();
  expect(first.readable.locked).toBe(false);
  expect(first.close).toHaveBeenCalledOnce();

  await serial.connect(115200, callbacks);
  await vi.waitFor(() => expect(callbacks.onPacket).toHaveBeenCalledWith([
    expect.objectContaining({ peak: 40, detected: true }),
    expect.objectContaining({ peak: 5, detected: false }),
  ]));
  await serial.disconnect();
  expect(second.open).toHaveBeenCalledWith({ baudRate: 115200 });
  expect(requestPort.mock.calls).toEqual([[], []]);
});

it('explains the browser requirement when Web Serial is unavailable', async () => {
  vi.stubGlobal('window', { isSecureContext: true });
  vi.stubGlobal('navigator', {});
  const serial = new ArduinoSerial();
  await expect(serial.connect(115200, { onOpen: vi.fn(), onPacket: vi.fn(), onClose: vi.fn() }))
    .rejects.toThrow('This browser does not expose local serial ports');
});
