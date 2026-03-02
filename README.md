# Klang.io API Test Script

Simple TypeScript script for testing Klang.io transcription from an audio file and downloading outputs (including Guitar Pro `gp5`).

## Required environment variables

- `KLANGIO_API_KEY`: your Klang.io API key.

## Run

```bash
KLANGIO_MODEL=guitar KLANGIO_OUTPUTS=gp5 bun run test-klangio.ts
```
