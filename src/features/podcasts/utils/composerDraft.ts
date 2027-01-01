import type { PodcastEpisode } from '../../../types/podcast';

/** Text of the publish form that was not sent yet. Files cannot be kept here. */
export interface ComposerDraft {
  title: string;
  description: string;
  tags: string;
  categories: string[];
}

export const composerDraftKey = (
  ownerName: string | null,
  episode: PodcastEpisode | null
) =>
  `qpodcasts-composer-draft:${JSON.stringify([ownerName, episode?.episodeId ?? null])}`;

export const readComposerDraft = (key: string): ComposerDraft | null => {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    return value &&
      [value.title, value.description, value.tags].every(
        (text) => typeof text === 'string'
      ) &&
      Array.isArray(value.categories) &&
      value.categories.every((item: unknown) => typeof item === 'string')
      ? value
      : null;
  } catch {
    return null;
  }
};
export const saveComposerDraft = (key: string, draft: ComposerDraft) => {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    /* The form works without storage. */
  }
};
export const clearComposerDraft = (key: string) => {
  try {
    localStorage.removeItem(key);
  } catch {
    /* Nothing was saved then. */
  }
};
