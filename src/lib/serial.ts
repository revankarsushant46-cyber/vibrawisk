import { PacketDecoder, type SensorReading } from './sensor';

interface SerialCallbacks {
  onOpen: () => void;
  onReading: (reading: SensorReading) => void;
  onClose: (message?: string) => void;
}

export function serialError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotFoundError': return 'No port was selected. Plug in your sensor and select its local serial port.';
      case 'SecurityError': return 'Serial access was blocked. Open the dashboard directly in a Web Serial browser and select the port.';
      case 'NetworkError': return 'Could not open the port. Close Serial Monitor, Serial Plotter, and any other app using that port.';
    }
  }
  return error instanceof Error ? error.message : 'Could not connect to the Arduino.';
}

export class ArduinoSerial {
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private task: Promise<void> | null = null;
  private opening = false;
  private closing = false;
  private disposed = false;

  async connect(baudRate: number, callbacks: SerialCallbacks) {
    if (!window.isSecureContext) throw new Error('Open the HTTPS dashboard or localhost to use serial ports.');
    if (typeof navigator.serial?.requestPort !== 'function') {
      throw new Error('This browser does not expose local serial ports. Open the dashboard in desktop Chrome or Edge, or use Demo mode here.');
    }
    if (this.opening || this.port || this.disposed) return;

    this.opening = true;
    try {
      const port = await navigator.serial.requestPort();
      if (this.disposed) return;
      await port.open({ baudRate });
      if (this.disposed) {
        await port.close().catch(() => undefined);
        return;
      }
      this.port = port;
      this.closing = false;
      callbacks.onOpen();
      this.task = this.read(port, callbacks);
    } finally {
      this.opening = false;
    }
  }

  async disconnect() {
    this.closing = true;
    try {
      await this.reader?.cancel();
    } catch {
      // A device that was just unplugged may have already closed the stream.
    }
    await this.task;
  }

  dispose() {
    this.disposed = true;
    void this.disconnect();
  }

  private async read(port: SerialPort, callbacks: SerialCallbacks) {
    let message: string | undefined;
    let consecutiveErrors = 0;
    try {
      while (!this.closing && port.readable) {
        const reader = port.readable.getReader();
        this.reader = reader;
        const decoder = new PacketDecoder();
        try {
          while (!this.closing) {
            const result = await reader.read();
            if (result.done) return;
            if (this.closing) break;
            consecutiveErrors = 0;
            decoder.push(result.value, callbacks.onReading);
          }
        } catch (error) {
          if (this.closing) break;
          if (!port.readable || ++consecutiveErrors >= 3) throw error;
        } finally {
          reader.releaseLock();
          this.reader = null;
        }
      }
    } catch {
      message = 'USB data stopped. Check the cable and reconnect the Arduino.';
    } finally {
      await port.close().catch(() => undefined);
      this.port = null;
      if (!this.disposed) {
        callbacks.onClose(this.closing ? undefined : message ?? 'Serial connection closed. Reconnect the Arduino to resume.');
      }
    }
  }
}
