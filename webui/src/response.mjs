export class ResponseError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function readResponse(response) {
  const fallback = ('HTTP ' + response.status + ' ' + response.statusText).trim();
  const text = await response.text();
  if (!text && response.ok) return undefined;
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ResponseError(response.status, response.ok ? fallback + ' (invalid JSON)' : fallback);
  }
  if (!response.ok) {
    const detail = typeof value?.error === 'string' ? value.error : value?.error?.message;
    throw new ResponseError(
      response.status,
      typeof detail === 'string' && detail ? detail : fallback,
    );
  }
  return value;
}
