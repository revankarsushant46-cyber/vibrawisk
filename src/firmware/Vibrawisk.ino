#include <Arduino.h>
#include <math.h>

constexpr byte sensorCount = 2;
const byte pins[sensorCount] = { A0, A1 };
constexpr int sampleCount = 100;
constexpr float noiseFloor = 5.0f;
constexpr float triggerOn = 8.0f;
constexpr float triggerOff = 5.0f;
constexpr float alpha = 0.3f;

float baseline[sensorCount] = {};
float smoothRms[sensorCount] = {};
bool detected[sensorCount] = {};

void setup() {
  Serial.begin(115200);
  long total[sensorCount] = {};
  for (int i = 0; i < 500; ++i) {
    for (byte s = 0; s < sensorCount; ++s) {
      analogRead(pins[s]);
      total[s] += analogRead(pins[s]);
    }
    delay(2);
  }
  for (byte s = 0; s < sensorCount; ++s) {
    baseline[s] = total[s] / 500.0f;
  }
}

void printMetric(const __FlashStringHelper *name, byte sensor, float value) {
  Serial.print(name);
  Serial.print(sensor);
  Serial.print(':');
  Serial.print(value, 2);
}

void loop() {
  float peak[sensorCount] = {};
  float sumSquares[sensorCount] = {};
  for (int i = 0; i < sampleCount; ++i) {
    unsigned long start = micros();
    for (byte s = 0; s < sensorCount; ++s) {
      analogRead(pins[s]);
      float signal = analogRead(pins[s]) - baseline[s];
      float amplitude = fabs(signal);
      if (amplitude > peak[s]) peak[s] = amplitude;
      if (amplitude >= noiseFloor) sumSquares[s] += signal * signal;
    }
    while (micros() - start < 1000UL) {}
  }

  for (byte s = 0; s < sensorCount; ++s) {
    float rms = sqrt(sumSquares[s] / sampleCount);
    smoothRms[s] = alpha * rms + (1.0f - alpha) * smoothRms[s];
    if (peak[s] >= triggerOn) detected[s] = true;
    else if (peak[s] <= triggerOff) detected[s] = false;
    float intensity = detected[s] ? min(100.0f, peak[s] / 260.0f * 100.0f) : 0.0f;

    if (s) Serial.print('\t');
    printMetric(F("Peak"), s + 1, peak[s]);
    printMetric(F("\tRMS"), s + 1, rms);
    printMetric(F("\tSmoothRMS"), s + 1, smoothRms[s]);
    printMetric(F("\tIntensity"), s + 1, intensity);
    Serial.print(F("\tDetection"));
    Serial.print(s + 1);
    Serial.print(':');
    Serial.print(detected[s] ? 100 : 0);
  }
  Serial.println();
}
