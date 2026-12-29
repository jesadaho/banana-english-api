# Live Talk captions agent

Host-only English captions for Live Talk (LiveKit Cloud agent + LiveKit Inference STT).
Uses the same LiveKit project as the API — no new API keys.

## Deploy (once)

```bash
brew install livekit-cli          # if not installed
cd agents/live-talk-captions
lk cloud auth                      # log in in the browser
lk project set-default <project>   # the project the API's LIVEKIT_URL points to
lk agent create                    # uses this Dockerfile; writes livekit.toml
```

Update later: `lk agent deploy`. Logs: `lk agent logs`.

### Thai translation (Pro Max in the app)

Finished lines are translated to Thai with Gemini (`gemini-3.1-flash-lite`,
then `gemini-3.5-flash-lite`; override with a comma-separated `CAPTIONS_TRANSLATE_MODEL`) and sent as topic `caption_tr`:
`{"id": "<segment id>", "th": "..."}`. Needs the secret `GEMINI_API_KEY`
(same key as the API). Without it the agent still captions, just no Thai.

```bash
lk agent update-secrets --secrets "GEMINI_API_KEY=<key>"   # see --help
lk agent deploy
```

## Run locally (optional)

```bash
cp .env.example .env.local         # fill LIVEKIT_URL / KEY / SECRET
uv sync && uv run src/agent.py dev
```

## How it is used

- The API dispatches `banana-captions` when a room is created
  (`LIVE_TALK_CAPTIONS_AGENT`, default `banana-captions`; set `off` to disable).
- Job metadata: `{"hostId": "<user id>"}`. Only that identity's mic is transcribed.
- Captions go out as data packets, topic `caption`:
  `{"id","spk","t","f"}` (f = final).
- The agent leaves 45 s after the host disconnects.
- Who Am I? (Live Talk game): while a turn runs (API state on topic `lt-game`),
  the captions follow the asker instead of the host, then go back to the host.
  The asker's app forwards its own final lines to `POST /live-talk/rooms/:id/game/guess`.

Cost: ~1 agent minute + 1 STT minute per room minute (Build plan: 1,000 agent minutes).
