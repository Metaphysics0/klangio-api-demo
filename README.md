# Klang.io API Test Script

Simple TypeScript script for testing Klang.io transcription from an audio file and downloading outputs (including Guitar Pro `gp5`).

## Required environment variables

- `KLANGIO_API_KEY` (or `API_KEY`): your Klang.io API key.

## Common environment variables

- `KLANGIO_AUDIO_PATH`: local audio file path to upload.
- `KLANGIO_OUTPUTS`: comma-separated outputs, for example `gp5` or `gp5,mxml` (default: `mxml`).
- `KLANGIO_MODEL`: model name (default: `universal`).
- `KLANGIO_API_BASE`: API base URL (default: `https://api.klang.io`).
- `KLANGIO_WEBHOOK_URL`: optional webhook URL.
- `KLANGIO_POLL_INTERVAL_MS`: status polling interval (default: `2000`).
- `KLANGIO_POLL_TIMEOUT_MS`: polling timeout (default: `120000`).
- `KLANGIO_DOWNLOAD_RESULT`: set to `false` to skip download (default: `true`).
- `KLANGIO_RESULT_FILE`: output file path when downloading a single output.
- `KLANGIO_DOWNLOAD_RETRY_COUNT`: download retry count (default: `15`).
- `KLANGIO_DOWNLOAD_RETRY_MS`: delay between download retries (default: `1500`).

## `.env` example

```env
KLANGIO_API_KEY=your_api_key_here
KLANGIO_AUDIO_PATH=/absolute/path/to/song.m4a
KLANGIO_OUTPUTS=gp5
```

## Run

```bash
tsx test-klangio.ts
```

## API flow used by the script

1. `POST /transcription?model=<model>[&webhook_url=<url>]`
   - Header: `kl-api-key: <KLANGIO_API_KEY>`
   - `multipart/form-data` body:
     - `file`: uploaded audio file
     - `outputs`: one or more values (for Guitar Pro use `gp5`)
2. Poll job status with `GET /job/{job_id}/status` (or `status_endpoint_url` from create response).
3. When status is done, download result with `GET /job/{job_id}/{output}`.
   - For Guitar Pro: `GET /job/{job_id}/gp5`
   - For MusicXML output `mxml`, the script downloads from `/job/{job_id}/xml`.
