import { tr } from './i18n.mjs';
import { Help } from './Help';
import { FieldHeading } from './SettingsHeading';
import type { PresetEditor } from './usePresetEditor';
type ModelProps = Pick<PresetEditor, 'preset' | 'setPreset' | 'files'>;
export function PresetModels({ preset, setPreset, files }: ModelProps) {
  const image = preset.type === 'image';
  const split = preset.videoVaeSplit;
  const options = (dir: string, value: string, blank = tr('default')) => (
    <>
      <option value="">{blank}</option>
      {value && !files[dir]?.some((f) => f.name === value) && (
        <option value={value}>
          {value}
          {tr('notFound')}
        </option>
      )}
      {files[dir]?.map((f) => (
        <option key={f.path} value={f.name}>
          {f.relative} · {(f.bytes / 1e9).toFixed(2)} GB
        </option>
      ))}
    </>
  );
  const quantField = (key: 'dit' | 'text' | 'vae-video-dec') => (
    <label className="quant-inline">
      Quant
      <Help topic="quant" />
      <select
        aria-label={`quant · ${key}`}
        value={preset.quant[key] || 'auto'}
        onChange={(event) =>
          setPreset({ ...preset, quant: { ...preset.quant, [key]: event.target.value } })
        }
      >
        {(key === 'vae-video-dec'
          ? ['auto', 'int8', 'int8:bf16', 'int4']
          : key === 'dit'
            ? ['auto', 'int8', 'w4a4', 'w4a8', 'nvfp4', 'nvfp4a8', 'bf16']
            : ['auto', 'int8', 'int4', 'w4a8', 'nvfp4', 'nvfp4a8', 'bf16']
        ).map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <div className="model-setting">
        <FieldHeading id="checkpoint-heading" topic="checkpoint">
          Checkpoint
        </FieldHeading>
        <div className="model-input-row">
          <select
            aria-labelledby="checkpoint-heading"
            value={preset.checkpoint}
            onChange={(e) => setPreset({ ...preset, checkpoint: e.target.value })}
          >
            {options('diffusion_models', preset.checkpoint, tr('selectOne'))}
          </select>
          {quantField('dit')}
        </div>
      </div>
      <div className="model-setting">
        <FieldHeading id="text-encoder-heading" topic="textEncoder">
          Text Encoder
        </FieldHeading>
        <div className="model-input-row">
          <select
            aria-labelledby="text-encoder-heading"
            value={preset.textEncoder}
            onChange={(event) => setPreset({ ...preset, textEncoder: event.target.value })}
          >
            {options('text_encoders', preset.textEncoder)}
          </select>
          {quantField('text')}
        </div>
      </div>
      {image ? (
        <>
          <div className="model-setting">
            <FieldHeading id="image-vae" topic="imageVae">
              Image VAE
            </FieldHeading>
            <select
              aria-labelledby="image-vae"
              value={preset.imageVae || ''}
              onChange={(e) => setPreset({ ...preset, imageVae: e.target.value })}
            >
              {options('vae', preset.imageVae || '', 'auto')}
            </select>
          </div>
          <div className="model-setting">
            <FieldHeading id="picture-vae" topic="pictureVae">
              Reference VAE
            </FieldHeading>
            <select
              aria-labelledby="picture-vae"
              value={preset.videoVae || ''}
              onChange={(e) => setPreset({ ...preset, videoVae: e.target.value })}
            >
              {options('vae', preset.videoVae || '', tr('telaDefault'))}
            </select>
          </div>
        </>
      ) : (
        <>
          <div className="model-setting">
            <FieldHeading id="video-vae-heading" topic="videoVae">
              Video VAE
            </FieldHeading>
            <div className="model-input-row">
              <select
                aria-labelledby="video-vae-heading"
                value={split ? ':split' : preset.videoVae || ''}
                onChange={(event) => {
                  const value = event.target.value;
                  setPreset({
                    ...preset,
                    videoVae: value === ':split' ? '' : value,
                    videoVaeSplit: value === ':split' ? { encoder: '', decoder: '' } : undefined,
                  });
                }}
              >
                <option value=":split">{tr('separateVae')}</option>
                {options('vae', preset.videoVae || '', 'auto')}
              </select>
              {!split && quantField('vae-video-dec')}
            </div>
          </div>
          {split &&
            (['encoder', 'decoder'] as const).map((part) => (
              <div key={part} className="model-setting">
                <FieldHeading id={'video-vae-' + part} topic="videoVae">
                  {part === 'encoder' ? 'Encoder' : 'Decoder'}
                </FieldHeading>
                <div className="model-input-row">
                  <select
                    aria-labelledby={'video-vae-' + part}
                    value={split[part]}
                    onChange={(event) =>
                      setPreset({
                        ...preset,
                        videoVaeSplit: { ...split, [part]: event.target.value },
                      })
                    }
                  >
                    {options('vae', split[part], 'auto')}
                  </select>
                  {part === 'decoder' && quantField('vae-video-dec')}
                </div>
              </div>
            ))}
          <div className="model-setting">
            <FieldHeading id="audio-vae-heading" topic="audioVae">
              Audio VAE
            </FieldHeading>
            <select
              aria-labelledby="audio-vae-heading"
              value={preset.audioVae || ''}
              onChange={(event) => setPreset({ ...preset, audioVae: event.target.value })}
            >
              {options('vae', preset.audioVae || '', tr('telaDefault'))}
            </select>
          </div>
        </>
      )}
      <LoraFields preset={preset} setPreset={setPreset} options={options} />
      <div className="model-setting">
        <FieldHeading id="plato-key-heading" topic="plato">
          Plato Key
        </FieldHeading>
        <select
          aria-labelledby="plato-key-heading"
          value={preset.platoKey}
          onChange={(e) => setPreset({ ...preset, platoKey: e.target.value })}
        >
          {options('plato_keys', preset.platoKey)}
        </select>
      </div>
      <div>
        <FieldHeading id="spark-heading" topic="spark">
          Spark
        </FieldHeading>
        <select
          aria-labelledby="spark-heading"
          value={preset.spark ? 'on' : 'off'}
          onChange={(e) => setPreset({ ...preset, spark: e.target.value === 'on' })}
        >
          <option value="on">{tr('enabled')}</option>
          <option value="off">{tr('disabled')}</option>
        </select>
      </div>
    </>
  );
}
function LoraFields({
  preset,
  setPreset,
  options,
}: Pick<ModelProps, 'preset' | 'setPreset'> & {
  options: (dir: string, value: string, blank: string) => React.ReactNode;
}) {
  type Lora = ModelProps['preset']['loras'][number];
  function update(index: number, patch: Partial<Lora>) {
    setPreset({
      ...preset,
      loras: preset.loras.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    });
  }
  return (
    <>
      <FieldHeading topic="lora">LoRA</FieldHeading>
      {preset.loras.map((l, i) => (
        <div className="lora-row" key={i}>
          <select
            aria-label={`LoRA ${i + 1}`}
            value={l.file}
            onChange={(e) => update(i, { file: e.target.value })}
          >
            {options('loras', l.file, tr('select'))}
          </select>
          <input
            aria-label={tr('strength')}
            type="number"
            step="0.05"
            value={l.strength}
            onChange={(e) => update(i, { strength: Number(e.target.value) })}
          />
          <select
            aria-label="LoRA mode"
            value={l.mode || ''}
            onChange={(e) => update(i, { mode: e.target.value })}
          >
            <option value="">{tr('automatic')}</option>
            <option>fold</option>
            <option>branch</option>
          </select>
          <button
            disabled={i === 0}
            onClick={() => {
              const loras = [...preset.loras];
              [loras[i - 1], loras[i]] = [loras[i], loras[i - 1]];
              setPreset({ ...preset, loras });
            }}
          >
            ↑
          </button>
          <button
            onClick={() => setPreset({ ...preset, loras: preset.loras.filter((_, n) => n !== i) })}
          >
            ×
          </button>
        </div>
      ))}
      <button
        onClick={() =>
          setPreset({
            ...preset,
            loras: [...preset.loras, { file: '', strength: 1, mode: '' }],
          })
        }
      >
        {tr('addLora')}
      </button>
    </>
  );
}
