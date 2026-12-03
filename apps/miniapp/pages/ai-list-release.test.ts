import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../config', () => ({ isPublicAiCreationEnabled: () => false }));

type ListPage = { data: { aiCreationEnabled?: boolean } };
const pages: ListPage[] = [];

beforeAll(async () => {
  vi.stubGlobal('Page', (page: ListPage) => pages.push(page));
  await import('./picture-books/picture-books');
  await import('./animations/animations');
});

afterAll(() => vi.unstubAllGlobals());

describe('release AI list entry copy', () => {
  it('marks both saved-work lists as read-only before rendering', () => {
    expect(pages).toHaveLength(2);
    for (const page of pages) expect(page.data.aiCreationEnabled).toBe(false);
  });

  it('does not instruct release users to start a frozen AI creation flow', () => {
    const pictureBooks = readFileSync(
      new URL('./picture-books/picture-books.wxml', import.meta.url),
      'utf8',
    );
    const animations = readFileSync(
      new URL('./animations/animations.wxml', import.meta.url),
      'utf8',
    );

    expect(pictureBooks).not.toContain('还没有绘本，请从故事正文创建');
    expect(pictureBooks).toContain('首发版暂不开放 AI 创作，已有作品仍可查看。');
    expect(animations).not.toContain('从故事正文制作脚本、分镜、场景视频与预览。</text>');
    expect(animations).toContain('查看已保存的动画作品；首发版暂不开放新的 AI 创作。');
    expect(animations).toContain('首发版暂不开放 AI 创作，已有作品仍可查看。');
    expect(animations).not.toContain('needsLogin');
    expect(animations).not.toContain('goToLogin');
    expect(pictureBooks).not.toContain('data-src=');
    expect(pictureBooks).toContain('data-id="{{item.id}}" binderror="onCoverError"');
  });
});
