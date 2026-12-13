import { describe, expect, it, vi } from 'vitest';
import { takeOverWaiting } from './update';

describe('taking a new version', () => {
  const container = (controller: object | null) => ({
    controller: controller as ServiceWorker | null,
    addEventListener: vi.fn(),
  });
  const waiting = () => ({ postMessage: vi.fn() });

  it('tells a waiting worker to take over, and loads the page again once it has', () => {
    const worker = waiting();
    const c = container({});
    const reload = vi.fn();
    expect(takeOverWaiting({ waiting: worker as unknown as ServiceWorker }, c, reload)).toBe(true);
    expect(worker.postMessage).toHaveBeenCalledOnce();
    expect(c.addEventListener).toHaveBeenCalledWith('controllerchange', reload, { once: true });
    expect(reload).not.toHaveBeenCalled();
  });

  it('does nothing with no worker waiting, or none in charge yet', () => {
    const worker = waiting();
    const reload = vi.fn();
    expect(takeOverWaiting({ waiting: null }, container({}), reload)).toBe(false);
    expect(
      takeOverWaiting({ waiting: worker as unknown as ServiceWorker }, container(null), reload),
    ).toBe(false);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });
});
