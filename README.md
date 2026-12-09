# VIBRAWISK

VIBRAWISK is the local web dashboard for a biomimetic whisker sensor built with a piezoelectric disc and an Arduino Uno. It reads processed vibration measurements from the Arduino over USB and records labeled experiments as CSV.

## Run locally

Install Node.js 22.12 or later. From this project folder, run the following commands.

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite in a desktop Chrome or Edge tab. The default is `http://localhost:5173`. Use **Demo** or append `?demo=1` to the URL to explore the controls with simulated readings. **Live USB** returns to the hardware view.

## Connect the Arduino

The hosted HTTPS dashboard works with the serial ports on the computer where you open it. Use a browser with Web Serial support, such as desktop Chrome or Edge. Each visitor selects a local port and grants permission through their own browser. The dashboard processes readings and exports CSV in that browser.

1. Plug the Arduino Uno into the computer over USB.
2. Close Arduino Serial Monitor, Serial Plotter, and any other app reading the same COM port.
3. Select **Connect device** and choose the Arduino's COM port in the browser prompt. The dashboard opens the port at 115200 baud and shows **Calibrating** while it waits for the first valid packet.
4. Use **Disconnect** to release the port. If the stream goes quiet for three seconds, the dashboard displays **Stale data** and resumes when valid data returns.

The port chooser accepts available serial devices without a manufacturer filter. For readings to appear, the selected device must send the VIBRAWISK packet format at 115200 baud. Each line from the Arduino summarizes 100 ADC samples. Web Serial requires a supported browser, HTTPS or localhost, and an explicit port selection. [Chrome Web Serial documentation](https://developer.chrome.com/docs/capabilities/serial)

```text
Peak:221.89\tRMS:124.76\tSmoothRMS:56.71\tIntensity:85.34\tDetection:100
```

The example uses `\t` to represent tab characters. The plot shows the transmitted summary values. It cannot reconstruct the raw piezo waveform.

## Monitor and record

- Choose a 10, 30, or 60 second window. Use **Pause graphs** to freeze the plots while sampling and recording continue. **Clear graphs** clears only the displayed chart history. **Autoscale amplitude** switches between a scale that fits the displayed data and the fixed 0–1023 ADC scale.
- **Total events** counts observed `Detection:0` to `Detection:100` transitions. If the session starts during a disturbance, its history row shows the observed portion and is marked **Partial** after it ends. An interrupted event ends at the last valid reading. The table retains up to 120 recent events. Its RMS column reports the RMS from the same packet as the maximum peak.
- Choose an experiment label and select **Start recording**. Select **Stop recording** and then **CSV** to download the capture. The CSV includes UTC receipt timestamps, elapsed milliseconds, source, experiment label, all four measurements and the original detection value. Demo exports contain `demo` in the filename and source column.
- A recording holds up to 200,000 packets, around 6–7 hours at the nominal packet rate. Export the current capture before starting a new one or reloading the page. The application keeps captures in browser memory until they are exported.
- Classification is shown as **Uncalibrated**. `src/lib/classification.ts` defines the interface for a future classifier. The sensor definition, parser, session, charts, and cards are reusable when adding inputs.

## Verify

```sh
npm test
npm run build
```

The tests cover serial packet parsing, streaming boundaries and recovery, rising-edge event counts, stale data, and recording independence. The production bundle is written to `dist/`.
