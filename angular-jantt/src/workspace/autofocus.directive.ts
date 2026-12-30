import { Directive, ElementRef, afterNextRender, inject } from '@angular/core';

/** The browser honours `autofocus` only once per page load, not for fields that open later. */
@Directive({ selector: '[autofocus]', standalone: true })
export class AutofocusDirective {
  constructor() {
    const field = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => field.focus());
  }
}
