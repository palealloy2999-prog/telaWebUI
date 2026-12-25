import { tr } from './i18n.mjs';
import type { Preset } from './types';
import './model-summary.css';

export function ModelSummary({ preset, checkpoint }: { preset?: Preset; checkpoint: string }) {
  return (
    <details className="model-summary">
      <summary>Models</summary>
      <dl>
        <dt>Checkpoint</dt>
        <dd title={checkpoint || preset?.checkpoint || tr('unloaded')}>
          {checkpoint || preset?.checkpoint || tr('unloaded')}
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
            tr('none')
          )}
        </dd>
        {preset?.type === 'image' ? (
          <>
            <dt>Reference VAE</dt>
            <dd title={preset.videoVae || 'auto'}>{preset.videoVae || 'auto'}</dd>
            <dt>Image VAE</dt>
            <dd title={preset.imageVae || 'auto'}>{preset.imageVae || 'auto'}</dd>
          </>
        ) : (
          <>
            {preset?.videoVaeSplit ? (
              <>
                <dt>VAE Encoder</dt>
                <dd title={preset.videoVaeSplit.encoder || 'auto'}>
                  {preset.videoVaeSplit.encoder || 'auto'}
                </dd>
                <dt>VAE Decoder</dt>
                <dd title={preset.videoVaeSplit.decoder || 'auto'}>
                  {preset.videoVaeSplit.decoder || 'auto'}
                </dd>
              </>
            ) : (
              <>
                <dt>Video VAE</dt>
                <dd title={preset?.videoVae || tr('telaDefault')}>
                  {preset?.videoVae || tr('telaDefault')}
                </dd>
              </>
            )}
            <dt>Audio VAE</dt>
            <dd title={preset?.audioVae || tr('telaDefault')}>
              {preset?.audioVae || tr('telaDefault')}
            </dd>
          </>
        )}
        <dt>Text Encoder</dt>
        <dd title={preset?.textEncoder || tr('telaDefault')}>
          {preset?.textEncoder || tr('telaDefault')}
        </dd>
      </dl>
    </details>
  );
}
