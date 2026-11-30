import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStoryWork, listStoryWorks, StoryApiError } from './story';
import { createPictureBook, listPictureBooks, PictureBookApiError } from './picture-book';
import { createAnimation, listAnimations, AnimationApiError } from './animation';

afterEach(() => vi.unstubAllGlobals());

describe('release AI read-only boundary', () => {
  it('stops all three AI creation flows before any network or paid provider activity', async () => {
    const request = vi.fn();
    vi.stubGlobal('wx', {
      getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
      request,
    });

    await expect(createStoryWork({} as never)).rejects.toBeInstanceOf(StoryApiError);
    await expect(createPictureBook({} as never)).rejects.toBeInstanceOf(PictureBookApiError);
    await expect(createAnimation({} as never)).rejects.toBeInstanceOf(AnimationApiError);
    expect(request).not.toHaveBeenCalled();
  });

  it('still lets existing story, picture-book and animation lists load in release', async () => {
    const requests: string[] = [];
    vi.stubGlobal('wx', {
      getAccountInfoSync: () => ({ miniProgram: { envVersion: 'release' } }),
      getStorageSync: () => '',
      request: (options: { url: string; success: (value: unknown) => void }) => {
        requests.push(options.url);
        options.success({ statusCode: 200, data: {} });
      },
    });

    await Promise.all([listStoryWorks(), listPictureBooks(), listAnimations()]);
    expect(requests).toHaveLength(3);
    expect(requests.every((url) => url.startsWith('https://api.pamboo.asia/api/v1/ai/'))).toBe(
      true,
    );
  });
});
