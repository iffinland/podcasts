import type { PodcastEpisode } from '../src/types/podcast';
import { readQdnDocument } from '../src/services/cache/qdnDocumentCache';
import { mapConcurrent } from '../src/services/qortal/mapConcurrent';
import {
  buildEpisodeFromMetadata,
  parsePodcastMetadata,
} from '../src/services/qdn/podcastQdnService';
import { discoverResources } from '../src/services/qdn/resourceDiscovery';

export const SOURCES = ['latest', 'random'] as const;
export type Source = (typeof SOURCES)[number];
const WANTED = 20;
// Withdrawn episodes stay in the index, so a few more have to be read.
const READ_AT_MOST = 60;
const BATCH = 5;

const shuffle = <T>(items: T[]): T[] => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

/** The index is complete first; only the episodes to show are then read. */
export const loadSource = async (source: Source): Promise<PodcastEpisode[]> => {
  const resources = (
    await discoverResources('qpodcasts-episode-', () => undefined, {
      priority: 'normal',
    })
  ).filter((item) => item.identifier.endsWith('-meta'));
  const changed = (item: (typeof resources)[number]) =>
    item.updated ?? item.created ?? 0;
  const order =
    source === 'random'
      ? shuffle(resources)
      : resources.sort((a, b) => changed(b) - changed(a));
  const found: PodcastEpisode[] = [];
  let failure: unknown;
  for (
    let from = 0;
    from < Math.min(order.length, READ_AT_MOST) && found.length < WANTED;
    from += BATCH
  )
    await mapConcurrent(
      order.slice(from, from + BATCH),
      BATCH,
      async (resource) => {
        try {
          const metadata = parsePodcastMetadata(
            await readQdnDocument('episodes', resource, { priority: 'normal' })
          );
          if (
            metadata?.status === 'active' &&
            resource.identifier ===
              `qpodcasts-episode-${metadata.episodeId}-meta`
          )
            found.push(
              buildEpisodeFromMetadata(
                resource.name,
                resource.identifier,
                metadata
              )
            );
        } catch (error) {
          failure = error;
        }
      }
    );
  if (!found.length && failure) throw failure;
  return (
    source === 'latest'
      ? found.sort((a, b) => b.updatedAt - a.updatedAt)
      : found
  ).slice(0, WANTED);
};
