import { TestBed } from '@angular/core/testing';
import { I18nService, provideI18n } from './i18n.service';
import { readLocale, readRegion } from './locale';
import { de } from './messages/de';
import { deWorkspace } from './messages/de-workspace';
import { en } from './messages/en';
import { interpolate, keysOf, registerDeAreas, registerDictionary, translate, type MessageKey } from './translate';

const fullDe = { ...de, ...deWorkspace };

function extractPlaceholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
}

function lookupPath(dict: unknown, dottedKey: string): string | undefined {
  let node = dict;
  for (const part of dottedKey.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

describe('i18n (de / en parity & I18nService)', () => {
  it('hat identische Schlüssel in de und en ohne leere Texte', () => {
    registerDeAreas(deWorkspace);
    const deKeys = keysOf(fullDe).sort();
    const enKeys = keysOf(en).sort();
    expect(enKeys).toEqual(deKeys);

    for (const key of deKeys) {
      const deVal = lookupPath(fullDe, key);
      const enVal = lookupPath(en, key);
      expect(deVal?.trim().length, `de.${key}`).toBeGreaterThan(0);
      expect(enVal?.trim().length, `en.${key}`).toBeGreaterThan(0);
    }
  });

  it('hat identische {Platzhalter} in de und en', () => {
    const deKeys = keysOf(fullDe);
    for (const key of deKeys) {
      const deVal = lookupPath(fullDe, key) ?? '';
      const enVal = lookupPath(en, key) ?? '';
      expect(extractPlaceholders(enVal), key).toEqual(extractPlaceholders(deVal));
    }
  });

  it('ersetzt Platzhalter und lässt fehlende sichtbar stehen', () => {
    expect(interpolate('Revision {revision}', { revision: 4 })).toBe('Revision 4');
    expect(interpolate('Plan {id} / {missing}', { id: 'A' })).toBe('Plan A / {missing}');
    registerDictionary('en', en);
    expect(translate('en', 'nav.revision' as MessageKey, { revision: 7 })).toBe('Revision 7');
    expect(translate('de', 'views.tasks' as MessageKey)).toBe('Aufgaben');
    expect(translate('en', 'views.tasks' as MessageKey)).toBe('Tasks');
  });

  it('wählt die Mehrzahlform nach count', () => {
    registerDeAreas(deWorkspace);
    registerDictionary('en', en);
    const days = (locale: 'de' | 'en', count: number) =>
      translate(locale, 'analytics.daysCount' as MessageKey, { count });
    expect([days('de', 0), days('de', 1), days('de', 2)]).toEqual(['0 Tage', '1 Tag', '2 Tage']);
    expect([days('en', 0), days('en', 1), days('en', 2)]).toEqual(['0 days', '1 day', '2 days']);
    expect(translate('en', 'views.tasks' as MessageKey, { count: 1 })).toBe('Tasks');
  });

  it('startet in der gespeicherten Sprache, sonst in der des Browsers, sonst auf Englisch', () => {
    localStorage.clear();
    expect(readLocale(localStorage, ['fr-FR', 'de-DE', 'en'])).toBe('de');
    expect(readRegion(localStorage, ['fr-FR', 'de-DE', 'en'])).toBe('DE');
    expect(readLocale(localStorage, ['fr-FR'])).toBe('en');
    localStorage.setItem('jantt.locale', 'de');
    expect(readLocale(localStorage, ['en-US'])).toBe('de');
  });

  it('wechselt Sprache und Region live und aktualisiert <html lang> und Intl-Locales', async () => {
    localStorage.setItem('jantt.locale', 'de');
    localStorage.setItem('jantt.region', 'AT');
    await TestBed.configureTestingModule({
      providers: [provideI18n()]
    }).compileComponents();

    const i18n = TestBed.inject(I18nService);
    await i18n.whenReady();

    expect(i18n.locale()).toBe('de');
    expect(i18n.region()).toBe('AT');
    expect(i18n.languageTag()).toBe('de-AT');
    expect(document.documentElement.lang).toBe('de-AT');
    expect(i18n.dateLocale()).toBe('de-AT');
    expect(i18n.intlLocale()).toBe('de-DE');
    expect(i18n.t('views.tasks')).toBe('Aufgaben');
    expect(i18n.formatDate('2027-01-05 09:30')).toBe('05.01.2027 09:30');

    await i18n.setLanguageChoice('en');
    expect(i18n.locale()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(i18n.dateLocale()).toBe('en-US');
    expect(i18n.formatDate('2027-01-05')).toBe('Jan 5, 2027');
    expect(i18n.t('views.tasks')).toBe('Tasks');

    await i18n.setLanguageChoice('de-DE');
    expect(i18n.locale()).toBe('de');
    expect(i18n.region()).toBe('DE');
    expect(document.documentElement.lang).toBe('de-DE');
    expect(i18n.dateLocale()).toBe('de-DE');
    expect(i18n.intlLocale()).toBe('de-DE');
    expect(i18n.t('views.tasks')).toBe('Aufgaben');

    // Reset default for subsequent specs
    await i18n.setLanguageChoice('de-AT');
  });
});
