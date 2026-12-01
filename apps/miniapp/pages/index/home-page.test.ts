import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPublicHome, type HomeResponse, type HomeSection } from '../../services/home';

vi.mock('../../config', () => ({ isPublicAiCreationEnabled: () => false }));
vi.mock('../../services/home', () => ({ getPublicHome: vi.fn() }));

type HomePage = {
  requestVersion: number;
  wasHidden: boolean;
  pageClosed: boolean;
  data: {
    loading: boolean;
    error: boolean;
    pageTitle: string;
    sections: HomeSection[];
    aiCreationEnabled: boolean;
  };
  setData(changes: Partial<HomePage['data']>): void;
  onShow(): void;
  onHide(): void;
  onUnload(): void;
  loadHome(): Promise<void>;
  openAction(event: { currentTarget: { dataset: { target: string } } }): void;
};

let registered: HomePage;
const read = vi.mocked(getPublicHome);
const navigateTo = vi.fn();

function home(id: string): HomeResponse {
  return {
    page: { key: 'HOME', title: `首页 ${id}` },
    sections: [{ id, sectionType: 'HERO', title: id, displayOrder: 1, config: {}, mediaUrl: null }],
  };
}

function page(): HomePage {
  return {
    ...registered,
    requestVersion: 0,
    wasHidden: false,
    pageClosed: false,
    data: { ...registered.data, sections: [] },
    setData(changes) {
      Object.assign(this.data, changes);
    },
  };
}

beforeAll(async () => {
  vi.stubGlobal('Page', (definition: HomePage) => {
    registered = definition;
  });
  vi.stubGlobal('wx', { navigateTo });
  await import('./index');
});
beforeEach(() => {
  vi.clearAllMocks();
});
afterAll(() => vi.unstubAllGlobals());

describe('home page weak-network and navigation lifecycle', () => {
  it('never lets an older successful response replace the latest home', async () => {
    let resolveOld: (result: HomeResponse) => void = () => {};
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    read.mockResolvedValueOnce(home('new'));
    const view = page();
    const oldLoad = view.loadHome();
    await view.loadHome();
    resolveOld(home('old'));
    await oldLoad;

    expect(view.data.pageTitle).toBe('首页 new');
    expect(view.data.sections.map((section) => section.id)).toEqual(['new']);
    expect(view.data.loading).toBe(false);
    expect(view.data.error).toBe(false);
  });

  it('ignores an older network failure after the latest content succeeds', async () => {
    let rejectOld: (error: Error) => void = () => {};
    read.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectOld = reject;
        }),
    );
    read.mockResolvedValueOnce(home('latest'));
    const view = page();
    const oldLoad = view.loadHome();
    await view.loadHome();
    rejectOld(new Error('stale connection'));
    await oldLoad;

    expect(view.data.sections[0]?.id).toBe('latest');
    expect(view.data.error).toBe(false);
  });

  it('discards hidden responses and fetches new content on return', async () => {
    let resolveHidden: (result: HomeResponse) => void = () => {};
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveHidden = resolve;
        }),
    );
    read.mockResolvedValueOnce(home('returned'));
    const view = page();
    const hiddenLoad = view.loadHome();
    view.onHide();
    resolveHidden(home('hidden'));
    await hiddenLoad;

    expect(view.data.sections).toEqual([]);
    view.onShow();
    await vi.waitFor(() => expect(view.data.sections[0]?.id).toBe('returned'));
    expect(view.data.loading).toBe(false);
  });

  it('does not accept responses or navigate after the page is unloaded', async () => {
    let resolveLate: (result: HomeResponse) => void = () => {};
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLate = resolve;
        }),
    );
    const view = page();
    const pending = view.loadHome();
    view.onUnload();
    resolveLate(home('too-late'));
    await pending;
    view.onShow();
    await view.loadHome();
    view.openAction({ currentTarget: { dataset: { target: 'shop' } } });

    expect(view.data.sections).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(navigateTo).not.toHaveBeenCalled();
  });
});
