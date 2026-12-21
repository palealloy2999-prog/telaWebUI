export function requestPreview(payload, omitted = '…') {
  const preview = JSON.parse(
    JSON.stringify({
      ...payload,
      refs: payload.refs.map((ref) => {
        if (ref?.storageKey) return 'data:' + ref.type + ';base64,' + omitted;
        if (typeof ref !== 'string' || !ref.startsWith('data:')) return ref;
        const comma = ref.indexOf(',');
        return comma < 0 ? omitted : ref.slice(0, comma + 1) + omitted;
      }),
    }),
  );
  delete preview.preview;
  if (payload.output_format === 'png') {
    if (preview.refs.length) preview.image = preview.refs;
    delete preview.refs;
  }
  return preview;
}
