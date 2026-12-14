import { tr } from './i18n.mjs';
import type { Health, LauncherStatus } from './types';

function Meter({ label, value, detail }: { label: string; value?: number; detail?: string }) {
  const temperature = label === 'Temp';
  const reading = value !== undefined && Number.isFinite(value) ? value : undefined;
  const text = reading === undefined ? '—' : Math.round(reading) + (temperature ? '°C' : '%');
  const title = `${temperature ? tr('gpuTemp') : label + tr('usage')} ${text}${detail ? ' · ' + detail : ''}`;
  return (
    <div
      className="resource-meter"
      data-resource={label}
      data-heat={
        temperature && reading !== undefined && reading > 70
          ? reading > 85
            ? 'hot'
            : 'warm'
          : undefined
      }
      title={title}
      role="img"
      aria-label={title}
    >
      <i style={{ width: `${Math.min(100, Math.max(0, reading ?? 0))}%` }} />
      <span>{label}</span>
      <strong>{text}</strong>
    </div>
  );
}

function capacity(used: number, total: number) {
  if (!(total > 0 && used >= 0 && used <= total)) return {};
  return { value: (100 * used) / total, detail: `${used.toFixed(1)} / ${total.toFixed(1)} GiB` };
}

export function ResourceMeters({
  memory,
  health,
}: {
  memory?: LauncherStatus['memory'];
  health?: Health | null;
}) {
  const gpu = memory?.gpu;
  const total = gpu?.totalMiB ?? health?.vram_total_mb ?? 0;
  const used = gpu?.usedMiB ?? (health ? Math.max(0, total - health.vram_free_mb) : NaN);
  return (
    <div className="memory-usage">
      <Meter label="CPU" value={memory?.cpuUsage} />
      <Meter
        label="RAM"
        {...capacity(
          (memory?.ramUsedBytes ?? 0) / 1024 ** 3,
          (memory?.ramTotalBytes ?? 0) / 1024 ** 3,
        )}
      />
      <Meter label="GPU" value={gpu?.utilization} />
      <Meter label="VRAM" {...capacity(used / 1024, total / 1024)} />
      <Meter label="Temp" value={gpu?.temperatureC} />
    </div>
  );
}
