import type { PodcastEpisode } from '../src/types/podcast';
import { episodeKey, type PlayerState } from './player';
import { SOURCES } from './sources';

const STORAGE_KEY = 'qpodcasts-widget-v1';
const POSITIONS_KEY = 'qpodcasts-widget-positions-v1';
const MAX_POSITIONS = 50;

const read = (key: string) => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* The widget works without storage. */
  }
};
const isEpisode = (value: PodcastEpisode) =>
  [value?.episodeId, value?.ownerName, value?.title].every(
    (text) => typeof text === 'string'
  ) &&
  typeof value.updatedAt === 'number' &&
  typeof value.audio?.identifier === 'string' &&
  typeof value.audio.name === 'string';

export const readSaved = (): Partial<
  Pick<PlayerState, 'source' | 'volume' | 'queue'>
> => {
  const value = read(STORAGE_KEY);
  return {
    ...(SOURCES.includes(value?.source) ? { source: value.source } : {}),
    ...(typeof value?.volume === 'number' &&
    value.volume >= 0 &&
    value.volume <= 1
      ? { volume: value.volume }
      : {}),
    ...(Array.isArray(value?.queue)
      ? { queue: value.queue.filter(isEpisode) }
      : {}),
  };
};
let savedText = '';
/** The chosen episode goes first, so that it is the one shown next time. */
export const saveWidget = ({ source, volume, queue, index }: PlayerState) => {
  const text = JSON.stringify({
    source,
    volume,
    queue: queue
      .slice(index)
      .concat(queue.slice(0, index))
      .map((episode) => ({ ...episode, description: '' })),
  });
  if (text === savedText) return;
  savedText = text;
  write(STORAGE_KEY, text);
};

type Positions = [key: string, seconds: number][];
const positions = (): Positions => {
  const value = read(POSITIONS_KEY);
  return Array.isArray(value)
    ? value.filter(
        (item) =>
          Array.isArray(item) &&
          typeof item[0] === 'string' &&
          Number.isFinite(item[1]) &&
          item[1] > 0
      )
    : [];
};
export const readPosition = (episode: PodcastEpisode) =>
  positions().find(([key]) => key === episodeKey(episode))?.[1] ?? 0;
export const savePosition = (episode: PodcastEpisode, seconds: number) => {
  const key = episodeKey(episode);
  const rest = positions().filter((item) => item[0] !== key);
  write(
    POSITIONS_KEY,
    JSON.stringify(
      (seconds >= 1 ? [[key, Math.floor(seconds)], ...rest] : rest).slice(
        0,
        MAX_POSITIONS
      )
    )
  );
};
