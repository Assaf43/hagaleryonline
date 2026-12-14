import type { ConfigService } from '@nestjs/config';
import type { ErrorEventsService } from './error-events.service.js';
import { InternalErrorsController } from './internal-errors.controller.js';

function setup() {
  const capture = vi.fn();
  const config = { get: () => undefined } as unknown as ConfigService;
  const controller = new InternalErrorsController({ capture } as unknown as ErrorEventsService, config);
  return { controller, capture };
}

describe('InternalErrorsController', () => {
  it('counts a report under ssr by default', () => {
    const { controller, capture } = setup();
    controller.report({ message: 'render failed' });
    expect(capture).toHaveBeenCalledWith({ kind: 'error', source: 'ssr', message: 'render failed' });
  });

  it('counts a failed staging deploy under staging_deploy', () => {
    const { controller, capture } = setup();
    controller.report({ source: 'staging_deploy', message: 'staging deploy failed: 0123456789ab at smoke' });
    expect(capture).toHaveBeenCalledWith({
      kind: 'error',
      source: 'staging_deploy',
      message: 'staging deploy failed: 0123456789ab at smoke',
    });
  });

  it('refuses source api', () => {
    const { controller, capture } = setup();
    expect(() => controller.report({ source: 'api', message: 'x' })).toThrow('invalid_source');
    expect(capture).not.toHaveBeenCalled();
  });
});
