import { ChangeDetectionStrategy, Component } from '@angular/core';
import { NewsletterForm } from '../newsletter/newsletter-form';
import { HOME_COPY } from './home.copy';

/** The newsletter sign-up as a home band (D3): the footer's form with a larger title and a line of text. */
@Component({
  selector: 'hg-home-newsletter',
  imports: [NewsletterForm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="section band">
      <hg-newsletter-form [title]="copy.newsletterTitle" [lead]="copy.newsletterText" [large]="true" />
    </div>
  `,
  styles: `
    :host {
      display: contents;
    }

    .band {
      display: grid;
      justify-items: center;
      margin-block: var(--space-5);
      padding-inline: var(--space-5);
      border-radius: var(--radius-lg);
      background: var(--color-surface-alt);
    }
  `,
})
export class HomeNewsletter {
  protected readonly copy = HOME_COPY;
}
