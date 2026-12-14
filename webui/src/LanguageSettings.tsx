import { SectionTitle, FieldHeading } from './SettingsHeading';
import { useState } from 'react';
import { api } from './api';
import { locale, setLocale, tr } from './i18n.mjs';

export function LanguageSettings({ notify }: { notify: (message: string) => void }) {
  const current = locale();
  const [choice, setChoice] = useState<typeof current | null>(null);
  const [saving, setSaving] = useState(false);
  async function apply() {
    if (!choice || saving || choice === current) return;
    setSaving(true);
    try {
      await api.savePreferences({ language: choice });
      setLocale(choice);
      setChoice(null);
      notify(tr('languageSaved'));
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="panel">
      <SectionTitle title={tr('language')} />
      <FieldHeading id="language-heading" topic="language">
        {tr('displayLanguage')}
      </FieldHeading>
      <div className="input-row">
        <select
          aria-labelledby="language-heading"
          disabled={saving}
          value={choice ?? current}
          onChange={(e) => setChoice(e.target.value === 'en' ? 'en' : 'ja')}
        >
          <option lang="ja" value="ja">
            日本語
          </option>
          <option lang="en" value="en">
            English
          </option>
        </select>
        <button
          className="primary"
          disabled={saving || !choice || choice === current}
          onClick={() => void apply()}
        >
          {tr('apply')}
        </button>
      </div>
    </section>
  );
}
