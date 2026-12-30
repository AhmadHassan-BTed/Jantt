import { Pipe, inject, type PipeTransform } from '@angular/core';
import { I18nService } from './i18n.service';

/** Impure for the same reason as `TranslatePipe`: dates follow a live language switch. */
@Pipe({ name: 'isoDate', standalone: true, pure: false })
export class IsoDatePipe implements PipeTransform {
  private readonly i18n = inject(I18nService);

  transform(iso: string | undefined): string {
    return iso ? this.i18n.formatDate(iso) : '—';
  }
}
