import { basename, extname } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";

type CreateJobResponse = {
  job_id: string;
  status_endpoint_url?: string;
  creation_date?: string;
  deletion_date?: string;
  gen_xml?: boolean;
  gen_midi?: boolean;
  gen_midi_quant?: boolean;
  gen_gp5?: boolean;
  gen_pdf?: boolean;
};

type JobStatusResponse = {
  status: string;
  [key: string]: unknown;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function loadDotEnv(filePath = ".env"): void {
  if (!existsSync(filePath)) return;
  const raw = readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const equalsIndex = trimmed.indexOf("=");
    if (equalsIndex < 1) continue;
    const key = trimmed.slice(0, equalsIndex).trim();
    let value = trimmed.slice(equalsIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function pickMimeType(filePath: string): string {
  const extension = extname(filePath).toLowerCase();
  if (extension === ".m4a") return "audio/mp4";
  if (extension === ".mp3") return "audio/mpeg";
  if (extension === ".wav") return "audio/wav";
  if (extension === ".flac") return "audio/flac";
  return "application/octet-stream";
}

function isCompletedStatus(status: string): boolean {
  return ["DONE", "COMPLETED", "FINISHED", "SUCCESS"].includes(status.toUpperCase());
}

function isFailedStatus(status: string): boolean {
  const normalized = status.toUpperCase();
  return (
    normalized.includes("FAIL") ||
    normalized.includes("ERROR") ||
    normalized === "CANCELED" ||
    normalized === "CANCELLED"
  );
}

function resultEndpointForOutput(output: string): string {
  // Klang uses /xml endpoint for mxml output retrieval.
  if (output.toLowerCase() === "mxml") return "xml";
  return output.toLowerCase();
}

function resultFileExtension(output: string): string {
  if (output.toLowerCase() === "mxml") return "mxml";
  if (output.toLowerCase() === "midi") return "mid";
  return output.toLowerCase();
}

loadDotEnv();

const API_KEY = process.env.KLANGIO_API_KEY ?? process.env.API_KEY;
const AUDIO_PATH =
  process.env.KLANGIO_AUDIO_PATH ?? "/Users/ryan/Desktop/test-songs/dew-trimmed.m4a";
const API_BASE = process.env.KLANGIO_API_BASE ?? "https://api.klang.io";
const MODEL = process.env.KLANGIO_MODEL ?? "universal";
const OUTPUTS = (process.env.KLANGIO_OUTPUTS ?? "mxml")
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);
const WEBHOOK_URL = process.env.KLANGIO_WEBHOOK_URL;
const POLL_INTERVAL_MS = Number(process.env.KLANGIO_POLL_INTERVAL_MS ?? "2000");
const POLL_TIMEOUT_MS = Number(process.env.KLANGIO_POLL_TIMEOUT_MS ?? "120000");
const SHOULD_DOWNLOAD = (process.env.KLANGIO_DOWNLOAD_RESULT ?? "true").toLowerCase() !== "false";
const DOWNLOAD_RETRY_COUNT = Number(process.env.KLANGIO_DOWNLOAD_RETRY_COUNT ?? "15");
const DOWNLOAD_RETRY_MS = Number(process.env.KLANGIO_DOWNLOAD_RETRY_MS ?? "1500");

if (!API_KEY) {
  throw new Error(
    "Missing API key. Set KLANGIO_API_KEY (or API_KEY) in your environment or .env."
  );
}

if (OUTPUTS.length === 0) {
  throw new Error("KLANGIO_OUTPUTS is empty. Example: KLANGIO_OUTPUTS=mxml");
}

async function createTranscriptionJob(): Promise<CreateJobResponse> {
  const audioBuffer = await readFile(AUDIO_PATH);
  const createUrl = new URL("/transcription", API_BASE);
  createUrl.searchParams.set("model", MODEL);
  if (WEBHOOK_URL) createUrl.searchParams.set("webhook_url", WEBHOOK_URL);

  const form = new FormData();
  const blob = new Blob([audioBuffer], { type: pickMimeType(AUDIO_PATH) });
  form.append("file", blob, basename(AUDIO_PATH));
  for (const output of OUTPUTS) {
    form.append("outputs", output);
  }

  const response = await fetch(createUrl, {
    method: "POST",
    headers: {
      "kl-api-key": API_KEY
    },
    body: form
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to create job (${response.status}): ${body}`);
  }

  return (await response.json()) as CreateJobResponse;
}

async function fetchJobStatus(statusUrl: string): Promise<JobStatusResponse> {
  const response = await fetch(statusUrl, {
    method: "GET",
    headers: {
      "kl-api-key": API_KEY
    }
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to fetch status (${response.status}): ${body}`);
  }

  return (await response.json()) as JobStatusResponse;
}

async function downloadResult(jobId: string, output: string): Promise<void> {
  const endpoint = resultEndpointForOutput(output);
  const resultUrl = new URL(`/job/${jobId}/${endpoint}`, API_BASE).toString();
  let lastBody = "";
  let lastStatus = 0;

  for (let attempt = 1; attempt <= DOWNLOAD_RETRY_COUNT; attempt += 1) {
    const response = await fetch(resultUrl, {
      method: "GET",
      headers: {
        "kl-api-key": API_KEY
      }
    });

    if (response.ok) {
      const outExt = resultFileExtension(output);
      const outputPath =
        process.env.KLANGIO_RESULT_FILE && OUTPUTS.length === 1
          ? process.env.KLANGIO_RESULT_FILE
          : `klangio-${jobId}.${outExt}`;
      const content = Buffer.from(await response.arrayBuffer());
      await writeFile(outputPath, content);
      console.log(`Saved result to ${outputPath}`);
      return;
    }

    const body = await response.text();
    lastBody = body;
    lastStatus = response.status;

    const isBlobNotReady =
      response.status === 404 &&
      (body.includes(`"code":"KL003"`) || body.toLowerCase().includes("blob does not exist"));

    if (isBlobNotReady && attempt < DOWNLOAD_RETRY_COUNT) {
      console.log(
        `Result ${endpoint} not ready yet (attempt ${attempt}/${DOWNLOAD_RETRY_COUNT}); retrying in ${DOWNLOAD_RETRY_MS}ms`
      );
      await sleep(DOWNLOAD_RETRY_MS);
      continue;
    }

    throw new Error(`Failed to download ${endpoint} (${response.status}): ${body}`);
  }

  throw new Error(`Failed to download ${endpoint} (${lastStatus}): ${lastBody}`);
}

function wasOutputGenerated(job: CreateJobResponse, output: string): boolean {
  const normalized = output.toLowerCase();
  if (normalized === "mxml" || normalized === "xml") return job.gen_xml ?? true;
  if (normalized === "midi") return job.gen_midi ?? true;
  if (normalized === "midi_quant" || normalized === "midi_unq") return job.gen_midi_quant ?? true;
  if (normalized === "gp5") return job.gen_gp5 ?? true;
  if (normalized === "pdf") return job.gen_pdf ?? true;
  return true;
}

async function main(): Promise<void> {
  console.log("Creating transcription job...");
  const job = await createTranscriptionJob();
  console.log("Job created:", job);

  const statusUrl = job.status_endpoint_url ?? `${API_BASE}/job/${job.job_id}/status`;
  const start = Date.now();

  while (Date.now() - start < POLL_TIMEOUT_MS) {
    const statusResponse = await fetchJobStatus(statusUrl);
    const status = String(statusResponse.status ?? "UNKNOWN");
    console.log(`[${new Date().toISOString()}] status=${status}`);

    if (isCompletedStatus(status)) {
      if (SHOULD_DOWNLOAD) {
        for (const output of OUTPUTS) {
          if (!wasOutputGenerated(job, output)) {
            console.log(`Skipping ${output}: API response indicates it was not generated for this job.`);
            continue;
          }
          await downloadResult(job.job_id, output);
        }
      }
      return;
    }

    if (isFailedStatus(status)) {
      throw new Error(`Job ended with status: ${status}`);
    }

    await sleep(POLL_INTERVAL_MS);
  }

  throw new Error(`Timed out waiting for completion after ${POLL_TIMEOUT_MS}ms`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
