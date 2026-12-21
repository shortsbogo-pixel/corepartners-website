/* 16kHz Mono 16-bit Little-Endian PCM Capture AudioWorklet for Gemini Live API */
class VoicePcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._targetRate = 16000;
    this._chunkSamples = 1600; // 100ms @ 16kHz
    this._outBuf = new Int16Array(this._chunkSamples);
    this._outIdx = 0;
    this._srcAcc = 0;
    this._srcCount = 0;
    this._phase = 0;
  }

  process(inputs) {
    const input = inputs && inputs[0] && inputs[0][0];
    if (!input || input.length === 0) return true;

    const ratio = sampleRate / this._targetRate;
    for (let i = 0; i < input.length; i++) {
      this._srcAcc += input[i];
      this._srcCount += 1;
      this._phase += 1;
      if (this._phase >= ratio) {
        this._phase -= ratio;
        const avg = this._srcCount > 0 ? this._srcAcc / this._srcCount : input[i];
        this._srcAcc = 0;
        this._srcCount = 0;
        const clamped = Math.max(-1, Math.min(1, avg));
        this._outBuf[this._outIdx++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
        if (this._outIdx >= this._chunkSamples) {
          const copy = this._outBuf.slice(0);
          this.port.postMessage(copy.buffer, [copy.buffer]);
          this._outIdx = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("voice-pcm-capture", VoicePcmCaptureProcessor);
