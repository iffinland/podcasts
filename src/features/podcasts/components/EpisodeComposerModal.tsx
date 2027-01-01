import { FormEvent, useEffect, useMemo, useState } from 'react';
import { PodcastEpisode } from '../../../types/podcast';
import { PODCAST_CATEGORIES } from '../constants/podcastCategories';
import type { SaveProgress } from '../hooks/usePodcastCrud';
import {
  type ComposerDraft,
  clearComposerDraft,
  composerDraftKey,
  readComposerDraft,
  saveComposerDraft,
} from '../utils/composerDraft';
import '../styles/episode-composer-modal.css';

interface EpisodeComposerModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  activeName: string | null;
  editingEpisode: PodcastEpisode | null;
  isSaving: boolean;
  errorMessage: string | null;
  saveProgress: SaveProgress | null;
  onClose: () => void;
  onCreate: (payload: {
    ownerName: string;
    title: string;
    description: string;
    tags: string[];
    categories: string[];
    audioFile: File;
    thumbnailFile?: File;
  }) => Promise<void>;
  onEdit: (payload: {
    episode: PodcastEpisode;
    title: string;
    description: string;
    tags: string[];
    categories: string[];
    newAudioFile?: File;
    newThumbnailFile?: File;
  }) => Promise<void>;
}

const toTagsArray = (value: string): string[] => {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
};

const tagsToText = (tags: string[]) => tags.join(', ');

const EpisodeComposerModal = ({
  isOpen,
  mode,
  activeName,
  editingEpisode,
  isSaving,
  errorMessage,
  saveProgress,
  onClose,
  onCreate,
  onEdit,
}: EpisodeComposerModalProps) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [thumbnailFile, setThumbnailFile] = useState<File | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isRestored, setIsRestored] = useState(false);
  const draftKey = composerDraftKey(
    activeName,
    mode === 'edit' ? editingEpisode : null
  );
  const original = useMemo(
    () => ({
      title: (mode === 'edit' && editingEpisode?.title) || '',
      description: (mode === 'edit' && editingEpisode?.description) || '',
      tags:
        mode === 'edit' && editingEpisode
          ? tagsToText(editingEpisode.tags)
          : '',
      categories: (mode === 'edit' && editingEpisode?.categories) || [],
    }),
    [mode, editingEpisode]
  );
  const fill = (draft: ComposerDraft) => {
    setTitle(draft.title);
    setDescription(draft.description);
    setTagsInput(draft.tags);
    setCategories(draft.categories);
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const draft = readComposerDraft(draftKey);
    fill(draft ?? original);
    setIsRestored(Boolean(draft));
    setAudioFile(null);
    setThumbnailFile(null);
    setSubmitError(null);
  }, [isOpen, draftKey, original]);

  /** Called on every change the user makes, never for the form's first state. */
  const change = (part: Partial<ComposerDraft>) => {
    const next = {
      title,
      description,
      tags: tagsInput,
      categories,
      ...part,
    };
    fill(next);
    if (JSON.stringify(next) === JSON.stringify(original))
      clearComposerDraft(draftKey);
    else saveComposerDraft(draftKey, next);
  };
  const isChanged =
    Boolean(audioFile || thumbnailFile) ||
    JSON.stringify({ title, description, tags: tagsInput, categories }) !==
      JSON.stringify(original);

  const modalTitle = useMemo(() => {
    return mode === 'edit' ? 'Edit episode' : 'Publish new episode';
  }, [mode]);

  const submitLabel = useMemo(() => {
    if (isSaving) {
      return mode === 'edit' ? 'Saving...' : 'Publishing...';
    }

    return mode === 'edit' ? 'Save changes' : 'Publish episode';
  }, [isSaving, mode]);

  if (!isOpen) {
    return null;
  }

  const toggleCategory = (category: string) => {
    change({
      categories: categories.includes(category)
        ? categories.filter((item) => item !== category)
        : [...categories, category],
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!activeName) {
      return;
    }

    const tags = toTagsArray(tagsInput);

    setSubmitError(null);
    if (mode === 'create' && !audioFile) return;
    // From here the unfinished publication itself is saved, with its files.
    clearComposerDraft(draftKey);

    try {
      if (mode === 'edit' && editingEpisode) {
        await onEdit({
          episode: editingEpisode,
          title,
          description,
          tags,
          categories,
          newAudioFile: audioFile ?? undefined,
          newThumbnailFile: thumbnailFile ?? undefined,
        });
        onClose();
        return;
      }

      if (!audioFile) {
        return;
      }

      await onCreate({
        ownerName: activeName,
        title,
        description,
        tags,
        categories,
        audioFile,
        thumbnailFile: thumbnailFile ?? undefined,
      });
      onClose();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to save episode.';
      setSubmitError(message);
      saveComposerDraft(draftKey, {
        title,
        description,
        tags: tagsInput,
        categories,
      });
    }
  };

  const visibleError = submitError ?? errorMessage;
  const showProgress =
    isSaving &&
    saveProgress &&
    ((mode === 'create' && saveProgress.operation === 'create') ||
      (mode === 'edit' && saveProgress.operation === 'edit'));

  return (
    <div
      className="episode-modal__backdrop"
      onClick={() => {
        // A click beside the form must not take the text away.
        if (!isChanged) onClose();
      }}
    >
      <section
        className="episode-modal surface"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="episode-modal__head">
          <h3>{modalTitle}</h3>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>

        <form
          className="episode-modal__form"
          onSubmit={(event) => void handleSubmit(event)}
        >
          {showProgress ? (
            <p className="episode-modal__status">{saveProgress.message}</p>
          ) : null}
          {isRestored && !isSaving ? (
            <div className="episode-modal__status" role="status">
              <p>
                Your unfinished text is back. Files are not kept: choose them
                again.
              </p>
              <button
                type="button"
                onClick={() => {
                  clearComposerDraft(draftKey);
                  fill(original);
                  setIsRestored(false);
                }}
              >
                Discard this draft
              </button>
            </div>
          ) : null}
          {visibleError ? (
            <p className="episode-modal__error">{visibleError}</p>
          ) : null}

          <label>
            Title
            <input
              type="text"
              value={title}
              onChange={(event) => change({ title: event.target.value })}
              required
              disabled={isSaving || !activeName}
            />
          </label>

          <label>
            Description
            <textarea
              value={description}
              onChange={(event) => change({ description: event.target.value })}
              rows={3}
              required
              disabled={isSaving || !activeName}
            />
          </label>

          <label>
            Tags
            <input
              type="text"
              value={tagsInput}
              onChange={(event) => change({ tags: event.target.value })}
              placeholder="web3, podcast, qortal"
              disabled={isSaving || !activeName}
            />
          </label>

          <fieldset className="episode-modal__categories">
            <legend>Categories</legend>
            <div className="episode-modal__categories-list">
              {PODCAST_CATEGORIES.map((category) => (
                <label
                  key={category}
                  className="episode-modal__category-option"
                >
                  <input
                    type="checkbox"
                    checked={categories.includes(category)}
                    onChange={() => toggleCategory(category)}
                    disabled={isSaving || !activeName}
                  />
                  <span>{category}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <label>
            Audio file {mode === 'edit' ? '(optional when editing)' : ''}
            <input
              type="file"
              accept="audio/*"
              onChange={(event) =>
                setAudioFile(event.target.files?.[0] ?? null)
              }
              required={mode === 'create'}
              disabled={isSaving || !activeName}
            />
          </label>

          <label>
            Thumbnail image (optional)
            <input
              type="file"
              accept="image/*"
              onChange={(event) =>
                setThumbnailFile(event.target.files?.[0] ?? null)
              }
              disabled={isSaving || !activeName}
            />
          </label>

          <button type="submit" disabled={isSaving || !activeName}>
            {submitLabel}
          </button>
        </form>
      </section>
    </div>
  );
};

export default EpisodeComposerModal;
