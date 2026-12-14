import { SectionTitle } from './SettingsHeading';
import { useState } from 'react';
import { api } from './api';
import { languages, locale, setLocale } from './i18n.mjs';

const title = 'Language settings';

export function LanguageSettings({ notify }: { notify: (message: string) => void }) {
  const current = locale();
  const [saving, setSaving] = useState(false);
  async function apply(language: typeof current) {
    if (saving || language === current) return;
    setSaving(true);
    setLocale(language);
    try {
      await api.savePreferences({ language });
    } catch (error) {
      setLocale(current);
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="panel">
      <SectionTitle title={title} />
      <select
        aria-label={title}
        disabled={saving}
        value={current}
        onChange={(e) => void apply(e.target.value)}
      >
        {languages().map(({ locale: code, name }) => (
          <option key={code} lang={code} value={code}>
            {name}
          </option>
        ))}
      </select>
    </section>
  );
}
