import { randomBytes, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const host = '127.0.0.1';
const port = 43170;
const authority = host + ':' + port;
const accessKey = randomBytes(24).toString('base64url');
const cli = process.argv[2] || 'arduino-cli';
const board = 'arduino:avr:uno';
const allowedOrigins = new Set([
  'https://vibrawisk.firmchasm4.chatgpt.site', 'http://localhost:5173', 'http://127.0.0.1:5173',
]);
const maxSketchBytes = 128 * 1024;
let busy = false;

class ApiError extends Error {
  constructor(status, message, log = '', retryable = false) {
    super(message);
    this.status = status;
    this.log = log;
    this.retryable = retryable;
  }
}

function arduino(args, operation, timeout = 120_000) {
  return new Promise((resolve, reject) => {
    const windows = process.platform === 'win32';
    let cleanup;
    let timer;
    const child = execFile(cli, args, { timeout: windows ? 0 : timeout, maxBuffer: 512 * 1024, windowsHide: true }, async (error, stdout, stderr) => {
      clearTimeout(timer);
      const log = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n').slice(-24_000);
      if (!error) return resolve({ stdout, log });
      if (error.code === 'ENOENT') return reject(new ApiError(503, 'Arduino CLI was not found. Install it or pass its path when starting the helper.'));
      if (cleanup || error.killed) {
        const stopped = await cleanup;
        const message = operation === 'Upload'
          ? 'The Uno programmer timed out. Reconnect the USB cable before trying again.'
          : operation + ' timed out.';
        return reject(new ApiError(422, message, log, operation === 'Upload' && stopped === true));
      }
      if (operation === 'Upload' && /access is denied|access denied|resource busy/i.test(log)) {
        return reject(new ApiError(422, 'The serial port is busy or inaccessible. Disconnect Live USB and close any other serial monitors, then try again.', log, true));
      }
      const missedBootloader = operation === 'Upload' && /not in sync|programmer is not responding/i.test(log);
      reject(new ApiError(422, missedBootloader ? 'The Uno bootloader did not respond. Reconnect the USB cable and try again.' : operation + ' failed.', log, missedBootloader));
    });
    if (windows && child.pid) {
      timer = setTimeout(() => {
        // Arduino CLI starts its own programmer. Stop both before the programmer can orphan its port handle.
        const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
        cleanup = new Promise(done => {
          execFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], { timeout: 5_000, windowsHide: true }, error => {
            if (error && child.exitCode === null && child.signalCode === null) child.kill();
            done(!error);
          });
        });
      }, timeout);
    }
  });
}

async function uploadSketch(args) {
  const attempt = () => arduino(args, 'Upload', 35_000);
  try {
    const uploaded = await attempt();
    return { log: uploaded.log, retried: false };
  } catch (first) {
    if (!(first instanceof ApiError) || !first.retryable) throw first;
    console.warn('Arduino upload interrupted. Retrying once after the port settles.');
    await delay(900);
    const firstLog = ['First attempt: ' + first.message, first.log].filter(Boolean).join('\n');
    try {
      const uploaded = await attempt();
      return { log: [firstLog, 'Retry succeeded.', uploaded.log].filter(Boolean).join('\n'), retried: true };
    } catch (second) {
      if (!(second instanceof ApiError)) throw second;
      const log = [firstLog, 'Second attempt: ' + second.message, second.log].filter(Boolean).join('\n');
      throw new ApiError(second.status, second.message, log);
    }
  }
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

async function listPorts() {
  const { stdout } = await arduino(['board', 'list', '--format', 'json'], 'Listing serial ports', 15_000);
  const result = JSON.parse(stdout);
  const detected = Array.isArray(result) ? result : result.detected_ports ?? [];
  return detected.filter(item => item.port?.protocol === 'serial' && typeof item.port.address === 'string')
    .map(item => ({
      address: item.port.address,
      label: item.matching_boards?.find(candidate => candidate.fqbn === board)?.name ?? item.port.label ?? item.port.address,
    }));
}

async function readSketch(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new ApiError(415, 'Expected JSON.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxSketchBytes * 2) {
      request.resume();
      throw new ApiError(413, 'The sketch is too large.');
    }
    chunks.push(chunk);
  }
  let input;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'The request did not contain valid JSON.');
  }
  if (typeof input?.source !== 'string' || !input.source.trim() || Buffer.byteLength(input.source) > maxSketchBytes) {
    throw new ApiError(400, 'Enter an Arduino sketch no larger than 128 KB.');
  }
  return input;
}

async function firmware(request, upload) {
  if (busy) throw new ApiError(409, 'The helper is already compiling or uploading a sketch.');
  busy = true;
  const tempRoot = resolve(tmpdir());
  let staging;
  try {
    const input = await readSketch(request);
    if (upload && (typeof input.port !== 'string' || input.port.startsWith('-')
      || !(await listPorts()).some(item => item.address === input.port))) {
      throw new ApiError(400, 'Choose a connected serial port and try again.');
    }
    staging = await mkdtemp(join(tempRoot, 'vibrawisk-'));
    const sketch = join(staging, 'Vibrawisk');
    const output = join(staging, 'build');
    await mkdir(sketch);
    await writeFile(join(sketch, 'Vibrawisk.ino'), input.source, 'utf8');
    const compiled = await arduino(['compile', '--fqbn', board, '--output-dir', output, sketch], 'Compilation');
    if (!upload) return { message: 'Sketch compiled for Arduino Uno.', log: compiled.log };
    const uploaded = await uploadSketch(['upload', '--verify', '--fqbn', board, '--port', input.port, '--input-dir', output, sketch]);
    return {
      message: 'Sketch uploaded and verified. The Uno runs it after reset.',
      retried: uploaded.retried,
      log: [compiled.log, uploaded.log].filter(Boolean).join('\n'),
    };
  } finally {
    if (staging && dirname(resolve(staging)) === tempRoot) await rm(staging, { recursive: true, force: true }).catch(() => {});
    busy = false;
  }
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (request.headers.host !== authority) return json(response, 403, { message: 'Use the local helper address.' });

  if (request.method === 'GET' && request.url === '/') {
    response.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return response.end('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>VIBRAWISK Firmware Helper</title><style>body{font:18px system-ui;margin:8vh auto;padding:0 20px;max-width:680px;color-scheme:light dark}code{display:block;padding:16px;border:1px solid #829287;border-radius:8px;overflow-wrap:anywhere;user-select:all}</style><h1>VIBRAWISK Firmware Helper</h1><p>Copy this code into the Firmware panel on VIBRAWISK. Keep the helper running while you compile or upload.</p><code id="pairing-code">' + accessKey + '</code><p>The code changes when you restart the helper.</p></html>');
  }

  const origin = request.headers.origin;
  if (!allowedOrigins.has(origin)) return json(response, 403, { message: 'Dashboard origin is not allowed.' });
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  if (request.method === 'OPTIONS') {
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST');
    response.setHeader('Access-Control-Allow-Private-Network', 'true');
    response.writeHead(204);
    return response.end();
  }

  const supplied = Buffer.from(request.headers.authorization ?? '');
  const expected = Buffer.from('Bearer ' + accessKey);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return json(response, 401, { message: 'Enter the pairing code from the local helper page.' });
  }

  try {
    if (request.method === 'GET' && request.url === '/api/ports') return json(response, 200, { ports: await listPorts() });
    if (request.method === 'POST' && (request.url === '/api/compile' || request.url === '/api/upload')) {
      const result = await firmware(request, request.url === '/api/upload');
      return json(response, 200, result);
    }
    json(response, 404, { message: 'Unknown firmware operation.' });
  } catch (error) {
    if (!response.headersSent) {
      if (error instanceof ApiError) return json(response, error.status, { message: error.message, log: error.log });
      json(response, 500, { message: 'The local firmware operation could not finish.' });
    }
  }
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'The firmware helper port is already in use.' : error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => console.log('Open http://' + authority + '/ to get your pairing code.'));
