# VIBRAWISK

VIBRAWISK is a web dashboard for a biomimetic whisker sensor system built with piezoelectric discs and an Arduino Uno. It reads processed vibration measurements from the Arduino over USB and records labeled experiments as CSV.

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
Peak1:221.89\tRMS1:124.76\tSmoothRMS1:56.71\tIntensity1:85.34\tDetection1:100\tPeak2:3.11\tRMS2:0.00\tSmoothRMS2:0.00\tIntensity2:0.00\tDetection2:0
```

The example uses `\t` to represent tab characters. Sensor 1 maps to A0 and Sensor 2 maps to A1. Both channels in a serial line share a receipt timestamp. Older sketches with unsuffixed field names still populate Sensor 1. The plot displays the transmitted window summaries.

## Monitor and record

- The **Combined signal** averages peak, RMS, smoothed RMS, and intensity across the sensors in each packet. Combined detection is active whenever either sensor detects a disturbance. Overlapping detections count as one combined event until all reporting sensors return to idle.
- **Individual piezos** shows both readings and plots at once. The overview controls set a 10, 30, or 60 second window for all plots. **Pause charts** freezes the display while sampling and recording continue. **Clear chart history** clears all plots. **Autoscale all amplitude charts** switches each plot between its own fitted scale and the shared 0–1023 ADC scale.
- Use the theme button in the header to switch between light and dark. The dashboard starts with your system appearance and remembers your choice on that browser.
- **Event history** filters the combined stream or either sensor. Event counts use observed rising edges. If the session starts during a disturbance, its history row shows the observed portion and is marked **Partial** after it ends. An interrupted event ends at the last valid reading. The table retains up to 120 events per view. Its RMS column reports the RMS from the same packet as the maximum peak in that view.
- Choose an experiment label and select **Start recording**. Select **Stop recording** and then **CSV** to download the capture. Recording captures every channel in the stream. Each CSV row identifies its sensor and includes a UTC receipt timestamp, elapsed milliseconds, source, experiment label, all four measurements, and the original detection value. Demo exports contain `demo` in the filename and source column.
- A recording holds up to 200,000 sensor readings, about 2 hours 47 minutes at 10 packets per second with two sensors. Export the current capture before starting a new one or reloading the page. The application keeps captures in browser memory.
- Classification is shown as **Uncalibrated**. `src/lib/classification.ts` defines the interface for a future classifier. The sensor definition, parser, session, charts, and cards are reusable when adding inputs.

## Verify

```sh
npm test
npm run build
```

The tests cover serial packet parsing, streaming boundaries and recovery, rising-edge event counts, stale data, and recording independence. The production bundle is written to `dist/`.
