import { Pipe, inject, type PipeTransform } from '@angular/core';
import { I18nService } from './i18n.service';
import type { MessageKey } from './translate';
import type { Params } from './types';

/** Impure standalone translation pipe reading `I18nService` signals so live switching updates every view. */
@Pipe({
  name: 't',
  standalone: true,
  pure: false
})
export class TranslatePipe implements PipeTransform {
  private readonly i18n = inject(I18nService);

  transform(key: MessageKey, params?: Params): string {
    return this.i18n.t(key, params);
  }
}
