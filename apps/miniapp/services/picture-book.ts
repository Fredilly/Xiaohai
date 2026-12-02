import { consumerToken, checkConsumerResponse } from './consumer-session';
import type {
  CreatePictureBookRequest,
  PictureBook,
  PictureBookDetail,
  PictureBookGenerationAccepted,
  PictureBookIllustrationAccepted,
  PictureBookJobStatus,
  PictureBookTextOperation,
  UpdatePictureBookCharacterRequest,
} from '@xiaohai/contracts/picture-book';
import { getApiBaseUrl, isPublicAiCreationEnabled } from '../config';

const token = consumerToken;

export class PictureBookApiError extends Error {
  constructor(readonly status: number) {
    super(`Picture Book API ${status}`);
  }
}

async function request<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' = 'GET',
  data?: object,
): Promise<T> {
  if (method !== 'GET' && !isPublicAiCreationEnabled()) throw new PictureBookApiError(503);
  const sessionToken = token();
  const response = await new Promise<WechatMiniprogram.RequestSuccessCallbackResult>(
    (resolve, reject) =>
      wx.request({
        timeout: 10000,
        url: `${getApiBaseUrl()}${path}`,
        method: method as WechatMiniprogram.RequestOption['method'],
        data,
        header: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {},
        success: resolve,
        fail: reject,
      }),
  );
  checkConsumerResponse(sessionToken, response.statusCode);
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new PictureBookApiError(response.statusCode);
  }
  return response.data as T;
}

export const createPictureBook = (input: CreatePictureBookRequest) =>
  request<PictureBook>('/api/v1/ai/picture-books', 'POST', input);
export const listPictureBooks = () =>
  request<{ pictureBooks: (PictureBook & { coverPlaybackUrl: string | null })[] }>(
    '/api/v1/ai/picture-books',
  );
export const getPictureBook = (id: string) =>
  request<PictureBookDetail>(`/api/v1/ai/picture-books/${id}`);
export const generatePictureBookPlan = (id: string, operation: PictureBookTextOperation) =>
  request<PictureBookGenerationAccepted>(`/api/v1/ai/picture-books/${id}/generate`, 'POST', {
    operation,
  });
export const getPictureBookJob = (id: string) =>
  request<PictureBookJobStatus>(`/api/v1/ai/picture-books/jobs/${id}`);
export const applyPictureBookJob = (bookId: string, jobId: string) =>
  request<PictureBookDetail>(`/api/v1/ai/picture-books/${bookId}/apply`, 'POST', { jobId });
export const updatePictureBookCharacter = (
  bookId: string,
  characterId: string,
  input: UpdatePictureBookCharacterRequest,
) =>
  request<PictureBookDetail>(
    `/api/v1/ai/picture-books/${bookId}/characters/${characterId}`,
    'PATCH',
    input,
  );
export const confirmPictureBookCharacters = (bookId: string) =>
  request<PictureBookDetail>(`/api/v1/ai/picture-books/${bookId}/characters/confirm`, 'POST', {});
export const reopenPictureBookCharacters = (bookId: string) =>
  request<PictureBookDetail>(`/api/v1/ai/picture-books/${bookId}/characters/reopen`, 'POST', {});
export const generateIllustration = (bookId: string, pageId: string, regenerate = false) =>
  request<PictureBookIllustrationAccepted>(
    `/api/v1/ai/picture-books/${bookId}/pages/${pageId}/illustrations${regenerate ? '/regenerate' : ''}`,
    'POST',
    {},
  );
export const listCharacterReferences = (bookId: string, characterId: string) =>
  request<{
    references: Array<{
      id: string;
      status: string;
      errorCode: string | null;
      provider: string;
      revisionNumber: number;
      playbackUrl: string | null;
      mediaAssetId: string | null;
    }>;
  }>(`/api/v1/ai/picture-books/${bookId}/characters/${characterId}/reference-images`);
export const generateCharacterReference = (bookId: string, characterId: string) =>
  request<{
    pictureBookId: string;
    characterId: string;
    referenceRevisionId: string;
    revisionNumber: number;
    status: 'QUEUED' | 'RUNNING' | 'READY' | 'FAILED';
  }>(`/api/v1/ai/picture-books/${bookId}/characters/${characterId}/reference-images`, 'POST', {});
export const selectCharacterReference = (bookId: string, characterId: string, revisionId: string) =>
  request<PictureBookDetail>(
    `/api/v1/ai/picture-books/${bookId}/characters/${characterId}/reference-images/${revisionId}/select`,
    'POST',
    { revisionId },
  );
