import { serverError, serverMessages } from '../../shared/server-errors.mjs';
import { tr } from './i18n.mjs';

// Old launchers and persisted job records only provide the original message.
export function localizeError(message, detail = serverError(message)) {
  const code = detail?.errorCode;
  if (!Object.hasOwn(serverMessages, code)) return message;
  const args = detail?.errorArgs ?? [];
  if (!Array.isArray(args) || args.length !== (serverMessages[code].match(/\{\d+\}/g)?.length ?? 0))
    return message;
  return tr(code, ...args);
}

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
      typeof detail === 'string' && detail
        ? localizeError(detail, value?.errorCode ? value : undefined)
        : fallback,
    );
  }
  return value;
}
