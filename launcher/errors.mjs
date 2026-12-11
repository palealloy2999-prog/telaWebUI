export function startupFailure(lines, code = null) {
  const reason = lines.findLast((line) => /^tela:\s|\b(?:error|fatal|exception)\b/i.test(line));
  if (reason) return `tela起動失敗: ${reason}`;
  const tail = lines.slice(-5).join('\n');
  return `tela起動失敗（終了コード: ${code ?? '不明'}）${tail ? '\n' + tail : ''}`;
}
