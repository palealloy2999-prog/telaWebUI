import type { Preset } from './types';
import './model-summary.css';

export function ModelSummary({ preset, checkpoint }: { preset?: Preset; checkpoint: string }) {
  return (
    <section className="model-summary" aria-label="使用するモデル">
      <dl>
        <dt>Checkpoint</dt>
        <dd title={checkpoint || preset?.checkpoint || '未読込'}>
          {checkpoint || preset?.checkpoint || '未読込'}
        </dd>
        <dt>LoRA</dt>
        <dd>
          {preset?.loras.length ? (
            <ul>
              {preset.loras.map((lora, index) => (
                <li key={`${lora.file}-${index}`} title={`${lora.file}（${lora.strength}）`}>
                  {lora.file}（{lora.strength}）
                </li>
              ))}
            </ul>
          ) : (
            'なし'
          )}
        </dd>
      </dl>
      <details>
        <summary>VAE / Text Encoder</summary>
        <dl>
          <dt>Video VAE</dt>
          <dd title={preset?.videoVae || 'tela既定'}>{preset?.videoVae || 'tela既定'}</dd>
          <dt>Audio VAE</dt>
          <dd title={preset?.audioVae || 'tela既定'}>{preset?.audioVae || 'tela既定'}</dd>
          <dt>Text Encoder</dt>
          <dd title={preset?.textEncoder || 'tela既定'}>{preset?.textEncoder || 'tela既定'}</dd>
        </dl>
      </details>
    </section>
  );
}
