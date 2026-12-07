export function printOutput(jsonMode: boolean, payload: unknown, text: string): void {
  if (jsonMode) {
    process.stdout.write(JSON.stringify(payload, null, 2) + "\n");
  } else {
    process.stdout.write(text.endsWith("\n") ? text : text + "\n");
  }
}

export function failOutput(jsonMode: boolean, message: string, details?: unknown, code = 1): never {
  if (jsonMode) {
    process.stdout.write(JSON.stringify({ ok: false, error: message, ...(details !== undefined ? { details } : {}) }, null, 2) + "\n");
  } else {
    process.stderr.write(`Error: ${message}\n`);
    if (Array.isArray(details)) {
      for (const line of details) process.stderr.write(`- ${String(line)}\n`);
    }
  }
  process.exit(code);
}
