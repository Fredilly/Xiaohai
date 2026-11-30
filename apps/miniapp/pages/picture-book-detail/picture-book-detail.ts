import type {
  PictureBookDetail,
  PictureBookPage,
  PictureBookTextOperation,
} from '@xiaohai/contracts/picture-book';
import { isPublicAiCreationEnabled } from '../../config';
import {
  applyPictureBookJob,
  generateIllustration,
  generatePictureBookPlan,
  getPictureBook,
  getPictureBookJob,
  PictureBookApiError,
  updatePictureBookCharacter,
  confirmPictureBookCharacters,
  reopenPictureBookCharacters,
  generateCharacterReference,
  listCharacterReferences,
  selectCharacterReference,
} from '../../services/picture-book';

const sleep = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

// Worker enforces a 600s minimum image deadline; keep UI polling beyond it without retrying.
const IMAGE_POLL_TIMEOUT_MS = 620_000;
const IMAGE_POLL_INTERVAL_MS = 1_000;
const emptyUnsavedCharacterIds: Record<string, boolean> = {};

type PlaybackReference = { playbackUrl: string | null };

function playbackUrls(
  detail: PictureBookDetail | null,
  references: Record<string, PlaybackReference[]>,
): string[] {
  return [
    ...(detail?.pages.flatMap((page) =>
      page.illustrations.map((revision) => revision.playbackUrl),
    ) ?? []),
    ...Object.values(references).flatMap((items) => items.map((item) => item.playbackUrl)),
  ]
    .filter((url): url is string => Boolean(url))
    .sort();
}

Page({
  data: {
    aiCreationEnabled: isPublicAiCreationEnabled(),
    id: '',
    detail: null as PictureBookDetail | null,
    references: {},
    characterBibleConfirmed: false,
    loading: true,
    busy: false,
    polling: false,
    error: '',
    imageError: false,
    unsavedCharacterIds: emptyUnsavedCharacterIds,
  },
  // A short-lived BOS GET signature must be reissued by the owned read API,
  // not logged, cached locally, or regenerated using a paid AI endpoint.
  refreshAfterHide: false,
  pageClosed: false,
  loadRevision: 0,
  onHide() {
    this.refreshAfterHide = true;
  },
  onShow() {
    if (!this.refreshAfterHide || !this.data.id || this.data.busy || this.data.polling) {
      return;
    }
    this.refreshAfterHide = false;
    void this.refresh();
  },
  onLoad(query: Record<string, string | undefined>) {
    this.setData({ id: String(query.id || '') });
    if (this.data.id) void this.load();
    else this.setData({ loading: false, error: '绘本参数无效' });
  },
  onUnload() {
    this.pageClosed = true;
    this.loadRevision += 1;
    this.pollingToken += 1;
    this.setData({ polling: false });
  },
  onImageError() {
    // WeChat image error strings can include signed bearer URLs; never log them.
    this.setData({ imageError: true });
  },
  pollingToken: 0,
  async refresh() {
    if (this.pageClosed || this.data.busy || this.data.polling) return;
    if (Object.values(this.data.unsavedCharacterIds).some(Boolean)) {
      this.setData({ error: '角色设定尚未保存，请先保存修改后再刷新。' });
      return;
    }
    // Keep user edits and mutations disabled until this read completes.
    this.setData({ busy: true });
    try {
      await this.load();
    } finally {
      if (!this.pageClosed) this.setData({ busy: false });
    }
  },
  revokePrivateContent(error: unknown) {
    if (!(error instanceof PictureBookApiError) || (error.status !== 401 && error.status !== 403)) {
      return false;
    }
    this.loadRevision += 1;
    this.pollingToken += 1;
    this.setData({
      detail: null,
      references: {},
      characterBibleConfirmed: false,
      imageError: false,
      unsavedCharacterIds: {},
      loading: false,
      busy: false,
      polling: false,
      error: '登录状态已失效，请重新登录后查看绘本。',
    });
    return true;
  },
  async load() {
    if (Object.values(this.data.unsavedCharacterIds).some(Boolean)) {
      this.setData({ error: '角色设定尚未保存，请先保存修改后再刷新。' });
      return;
    }
    const revision = ++this.loadRevision;
    try {
      const detail = await getPictureBook(this.data.id);
      if (this.pageClosed || revision !== this.loadRevision) return;
      const references = await Promise.all(
        detail.characters.map(async (character) => {
          try {
            return {
              characterId: character.characterId,
              items: (await listCharacterReferences(this.data.id, character.characterId))
                .references,
              unavailable: false,
            };
          } catch (error) {
            // Reference thumbnails must not make the owned book unreadable on a
            // transient failure, but an auth denial must still hide its content.
            if (
              error instanceof PictureBookApiError &&
              (error.status === 401 || error.status === 403)
            ) {
              throw error;
            }
            return { characterId: character.characterId, items: [], unavailable: true };
          }
        }),
      );
      if (this.pageClosed || revision !== this.loadRevision) return;
      const freshReferences = Object.fromEntries(
        references.map(({ characterId, items }) => [characterId, items]),
      );
      const previousUrls = playbackUrls(this.data.detail, this.data.references);
      const freshUrls = playbackUrls(detail, freshReferences);
      const urlChanged =
        previousUrls.length !== freshUrls.length ||
        previousUrls.some((url, index) => url !== freshUrls[index]);
      const referencesUnavailable = references.some((item) => item.unavailable);
      this.setData({
        detail,
        references: freshReferences,
        imageError: this.data.imageError && (!urlChanged || referencesUnavailable),
        characterBibleConfirmed:
          detail.characters.length > 0 &&
          detail.characters.every((character) => character.confirmed && character.locked),
        error: referencesUnavailable
          ? '部分角色参考图未加载，绘本内容仍可查看；请刷新状态重试。'
          : '',
      });
    } catch (error) {
      if (!this.pageClosed && revision === this.loadRevision) {
        if (!this.revokePrivateContent(error)) {
          this.setData({ error: '绘本加载失败' });
        }
      }
    } finally {
      if (!this.pageClosed && revision === this.loadRevision) this.setData({ loading: false });
    }
  },
  async reference(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const characterId = String(event.currentTarget.dataset.characterId || '');
    this.loadRevision += 1;
    this.setData({ busy: true, error: '' });
    const pollingToken = ++this.pollingToken;
    let acceptedByServer = false;
    try {
      const accepted = await generateCharacterReference(this.data.id, characterId);
      acceptedByServer = true;
      if (this.pageClosed || pollingToken !== this.pollingToken) return;
      this.setData({ polling: true });
      const deadline = Date.now() + IMAGE_POLL_TIMEOUT_MS;
      while (Date.now() < deadline && this.data.polling && pollingToken === this.pollingToken) {
        const result = (await listCharacterReferences(this.data.id, characterId)).references;
        if (this.pageClosed || pollingToken !== this.pollingToken) return;
        this.setData({ [`references.${characterId}`]: result });
        const revision = result.find((item) => item.id === accepted.referenceRevisionId);
        if (revision?.status === 'READY') {
          await this.load();
          return;
        }
        if (revision?.status === 'FAILED') {
          this.setData({
            error: `参考图生成失败（${revision.errorCode || 'REFERENCE_GENERATION_FAILED'}）`,
          });
          return;
        }
        await sleep(IMAGE_POLL_INTERVAL_MS);
      }
      if (!this.pageClosed && pollingToken === this.pollingToken && this.data.polling) {
        this.setData({ error: '参考图仍在后台处理中，请稍后返回绘本查看最新状态。' });
      }
    } catch (error) {
      if (!this.pageClosed && pollingToken === this.pollingToken) {
        if (!this.revokePrivateContent(error)) {
          this.setData({
            error:
              error instanceof PictureBookApiError && error.status === 503 && !acceptedByServer
                ? '参考图生成未开启（安全关闭）'
                : acceptedByServer
                  ? '参考图状态查询失败，请稍后查看任务结果。'
                  : '参考图请求状态未确认，请稍后查看任务结果。',
          });
        }
      }
    } finally {
      if (!this.pageClosed && pollingToken === this.pollingToken) {
        this.setData({ busy: false, polling: false });
      }
    }
  },
  async selectReference(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const characterId = String(event.currentTarget.dataset.characterId || '');
    const revisionId = String(event.currentTarget.dataset.revisionId || '');
    this.loadRevision += 1;
    this.setData({ busy: true, error: '' });
    try {
      this.setData({
        detail: await selectCharacterReference(this.data.id, characterId, revisionId),
      });
      await this.load();
    } catch {
      this.setData({ error: '参考图选择失败，请重试。' });
    } finally {
      this.setData({ busy: false });
    }
  },
  async generatePlan(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const detail = this.data.detail;
    if (
      !detail ||
      detail.characters.length === 0 ||
      detail.characters.some((character) => !character.confirmed || !character.locked)
    ) {
      this.setData({ error: '请先保存并确认角色设定' });
      return;
    }
    const operation = String(event.currentTarget.dataset.operation) as PictureBookTextOperation;
    this.loadRevision += 1;
    this.setData({ busy: true, error: '' });
    try {
      const accepted = await generatePictureBookPlan(this.data.id, operation);
      for (let index = 0; index < 90; index += 1) {
        const job = await getPictureBookJob(accepted.jobId);
        if (job.status === 'SUCCEEDED') {
          this.setData({ detail: await applyPictureBookJob(this.data.id, job.jobId) });
          return;
        }
        if (job.status === 'FAILED' || job.status === 'CANCELLED') {
          throw new Error(job.lastErrorCode || job.status);
        }
        await sleep(1000);
      }
      throw new Error('polling timeout');
    } catch (error) {
      this.setData({
        error:
          error instanceof PictureBookApiError && error.status === 503
            ? 'AI 功能未开启（安全关闭）'
            : '生成失败，请稍后重试。',
      });
    } finally {
      this.setData({ busy: false });
    }
  },
  editCharacterField(event: {
    currentTarget: { dataset: Record<string, string> };
    detail: { value?: string };
  }) {
    const index = Number(event.currentTarget.dataset.index);
    const field = String(event.currentTarget.dataset.field) as
      'name' | 'description' | 'canonicalVisualPrompt';
    const value = String(event.detail.value || '');
    const detail = this.data.detail;
    if (!detail || detail.characters[index]?.locked || this.data.busy) return;
    const characterId = detail.characters[index]!.characterId;
    this.loadRevision += 1;
    const characters = detail.characters.map((character, characterIndex) =>
      characterIndex === index ? { ...character, [field]: value } : character,
    );
    this.setData({
      detail: { ...detail, characters },
      unsavedCharacterIds: { ...this.data.unsavedCharacterIds, [characterId]: true },
    });
  },
  async saveCharacter(event: WechatMiniprogram.TouchEvent) {
    const index = Number(event.currentTarget.dataset.index);
    const character = this.data.detail?.characters[index];
    if (this.data.busy || !character || character.locked) return;
    this.loadRevision += 1;
    this.setData({ busy: true, error: '' });
    try {
      const saved = await updatePictureBookCharacter(this.data.id, character.characterId, {
        name: character.name,
        description: character.description,
        canonicalVisualPrompt: character.canonicalVisualPrompt,
      });
      const editedCharacters = this.data.detail?.characters ?? [];
      const remainingUnsaved = { ...this.data.unsavedCharacterIds, [character.characterId]: false };
      this.setData({
        detail: {
          ...saved,
          characters: saved.characters.map((item) =>
            remainingUnsaved[item.characterId]
              ? (editedCharacters.find((current) => current.characterId === item.characterId) ??
                item)
              : item,
          ),
        },
        unsavedCharacterIds: remainingUnsaved,
      });
    } catch {
      this.setData({ error: '角色设定保存失败，请重试。' });
    } finally {
      this.setData({ busy: false });
    }
  },
  async confirmCharacters() {
    if (this.data.busy) return;
    if (Object.values(this.data.unsavedCharacterIds).some(Boolean)) {
      this.setData({ error: '请先保存所有角色设定，再确认。' });
      return;
    }
    this.loadRevision += 1;
    this.setData({ busy: true, error: '' });
    try {
      const detail = await confirmPictureBookCharacters(this.data.id);
      this.setData({
        detail,
        characterBibleConfirmed:
          detail.characters.length > 0 &&
          detail.characters.every((item) => item.confirmed && item.locked),
      });
    } catch {
      this.setData({ error: '角色设定确认失败，请重试。' });
    } finally {
      this.setData({ busy: false });
    }
  },
  async reopenCharacters() {
    if (this.data.busy) return;
    this.loadRevision += 1;
    this.setData({ busy: true, error: '' });
    try {
      const detail = await reopenPictureBookCharacters(this.data.id);
      this.setData({ detail, characterBibleConfirmed: false });
    } catch {
      this.setData({ error: '重新编辑角色设定失败，请重试。' });
    } finally {
      this.setData({ busy: false });
    }
  },
  openPreview() {
    if (!this.data.id || !this.data.detail?.pages.length) return;
    void wx.navigateTo({
      url: `/pages/picture-book-preview/picture-book-preview?id=${encodeURIComponent(this.data.id)}`,
    });
  },
  async illustrate(event: WechatMiniprogram.TouchEvent) {
    if (this.data.busy) return;
    const pageId = String(event.currentTarget.dataset.pageId || '');
    const regenerate = String(event.currentTarget.dataset.regenerate || '') === 'true';
    if (!pageId) return;
    this.loadRevision += 1;
    this.setData({ busy: true, error: '' });
    const pollingToken = ++this.pollingToken;
    let acceptedByServer = false;
    let failedErrorCode: string | null = null;
    try {
      const accepted = await generateIllustration(this.data.id, pageId, regenerate);
      acceptedByServer = true;
      if (this.pageClosed || pollingToken !== this.pollingToken) return;
      this.setData({ polling: true });
      const deadline = Date.now() + IMAGE_POLL_TIMEOUT_MS;
      while (Date.now() < deadline && this.data.polling && pollingToken === this.pollingToken) {
        const detail = await getPictureBook(this.data.id);
        if (this.pageClosed || pollingToken !== this.pollingToken) return;
        this.setData({ detail });
        const page = detail.pages.find((item: PictureBookPage) => item.id === pageId);
        const latest = page?.illustrations.find((item) => item.id === accepted.illustrationId);
        if (latest?.status === 'READY') return;
        if (latest?.status === 'FAILED') {
          failedErrorCode = latest.errorCode || 'ILLUSTRATION_FAILED';
          throw new Error('ILLUSTRATION_FAILED');
        }
        await sleep(IMAGE_POLL_INTERVAL_MS);
      }
      if (!this.pageClosed && pollingToken === this.pollingToken && this.data.polling) {
        this.setData({ error: '插画仍在后台处理中，请稍后返回绘本查看最新状态。' });
      }
    } catch (error) {
      if (!this.pageClosed && pollingToken === this.pollingToken) {
        if (!this.revokePrivateContent(error)) {
          this.setData({
            error:
              error instanceof PictureBookApiError && error.status === 503 && !acceptedByServer
                ? '图片生成未开启（安全关闭）'
                : error instanceof Error && error.message === 'ILLUSTRATION_FAILED'
                  ? `插画生成失败（${failedErrorCode || 'ILLUSTRATION_FAILED'}）`
                  : acceptedByServer
                    ? '插画状态查询失败，请稍后查看任务结果。'
                    : '插画请求状态未确认，请稍后查看任务结果。',
          });
        }
      }
    } finally {
      if (!this.pageClosed && pollingToken === this.pollingToken) {
        this.setData({ busy: false, polling: false });
      }
    }
  },
});
