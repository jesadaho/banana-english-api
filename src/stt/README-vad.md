# WAV voice activity detection

The STT endpoint runs Silero VAD locally before sending PCM16 WAV to GCP.
Other formats pass through unchanged. If VAD fails or detects no speech,
the original audio is sent to preserve quiet or very short utterances.

Set `STT_VAD_MODE` to one of:

- `on` (default) trims silence before GCP recognition.
- `shadow` logs the proposed duration while sending the original WAV.
- `off` bypasses VAD.

Logs include `originalMs`, `trimmedMs`, and `speech` without audio or transcripts.
The filter keeps 300 ms around speech and preserves pauses up to 800 ms.
Evaluate short, quiet, and hesitant learner recordings before enabling trimming
in production.

The model is Silero VAD v5.1.2 from
https://github.com/snakers4/silero-vad/blob/v5.1.2/src/silero_vad/data/silero_vad.onnx
and is distributed under the accompanying `silero-LICENSE.txt`.
