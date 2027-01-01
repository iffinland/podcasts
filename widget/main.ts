import logo from './logo.webp';
import {
  claimPlayback,
  onPlaybackClaimed,
} from '../src/services/media/playbackFocus';
import {
  forgetMediaReady,
  waitForQdnMedia,
} from '../src/services/media/qdnMedia';
import { requestQortal } from '../src/services/qortal/qortalClient';
import {
  getAudioResourceUrl,
  getThumbnailResourceUrl,
} from '../src/services/qdn/podcastQdnService';
import type { PodcastEpisode } from '../src/types/podcast';
import { episodeKey, WidgetPlayer, type PlayerState } from './player';
import { readPosition, readSaved, savePosition, saveWidget } from './saved';
import { loadSource, type Source } from './sources';
import './widget.css';

const REFRESH_AFTER_MS = 10 * 60_000;
const BACK_SECONDS = 15;
const AHEAD_SECONDS = 30;
const params = new URLSearchParams(location.search);

/* ---------- Page. Fixed markup; texts from QDN are only set as text. ---------- */
const icon = (path: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const PLAY = icon('M8 5v14l11-7z');
const PAUSE = icon('M6 5h4v14H6zm8 0h4v14h-4z');
document.body.innerHTML = `
<main>
  <div class="top">
    <button class="cover" type="button"><img alt="" /></button>
    <div class="names">
      <div class="title"></div>
      <div class="artist"></div>
      <div class="status" role="status"></div>
    </div>
    <button class="open icon" type="button" aria-label="Open Q-Podcasts" title="Open Q-Podcasts">${icon('M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3z')}</button>
  </div>
  <div class="progress">
    <span class="time">0:00</span>
    <input class="seek" type="range" min="0" max="0" value="0" step="1" aria-label="Position" />
    <span class="length">0:00</span>
  </div>
  <div class="controls">
    <button class="previous icon" type="button" aria-label="Previous">${icon('M6 6h2v12H6zm3.5 6 8.5 6V6z')}</button>
    <button class="back jump icon" type="button" aria-label="Back ${BACK_SECONDS} seconds">−${BACK_SECONDS}</button>
    <button class="play icon" type="button"></button>
    <button class="ahead jump icon" type="button" aria-label="Forward ${AHEAD_SECONDS} seconds">+${AHEAD_SECONDS}</button>
    <button class="next icon" type="button" aria-label="Next">${icon('m6 18 8.5-6L6 6zM16 6v12h2V6z')}</button>
    <label class="volume">${icon('M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12')}
      <input type="range" min="0" max="1" step="0.05" aria-label="Volume" /></label>
  </div>
  <div class="sources" role="group" aria-label="Episodes to play">
    <button type="button" data-source="latest">Latest</button>
    <button type="button" data-source="random">Random</button>
  </div>
  <div class="list"></div>
</main>`;
const find = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const cover = find<HTMLImageElement>('.cover img');
const seek = find<HTMLInputElement>('.seek');
const volume = find<HTMLInputElement>('.volume input');
const list = find('.list');
const playButton = find<HTMLButtonElement>('.play');
const sourceButtons = [
  ...document.querySelectorAll<HTMLButtonElement>('[data-source]'),
];

/* ---------- Drawing ---------- */
let visible = true;
let seeking = false;
let drawn: Partial<PlayerState> = {};
let drawnEpisode: PodcastEpisode | undefined;
let shownId: string | undefined;
let coverRun = 0;
let loadedAt = 0;

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds || 0));
  const two = (value: number) => String(value).padStart(2, '0');
  const minutes = Math.floor(whole / 60);
  return minutes < 60
    ? `${minutes}:${two(whole % 60)}`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(whole % 60)}`;
};
const setText = (selector: string, value: string) => {
  const element = find(selector);
  if (element.textContent !== value) element.textContent = value;
};
cover.src = logo;
const drawCover = async (episode?: PodcastEpisode) => {
  const run = ++coverRun;
  cover.src = logo;
  if (!episode?.thumbnail) return;
  const url = await getThumbnailResourceUrl(episode).catch(() => null);
  if (url && run === coverRun) cover.src = url;
};
cover.onerror = () => {
  if (cover.getAttribute('src') !== logo) cover.src = logo;
};
let drawnIds = '';
const drawList = (state: PlayerState) => {
  const ids = state.queue.map((episode) => episodeKey(episode)).join('\n');
  if (ids !== drawnIds) {
    drawnIds = ids;
    list.replaceChildren(
      ...state.queue.map((_, index) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.append(
          document.createElement('span'),
          document.createElement('span')
        );
        row.onclick = () => player.playAt(index);
        return row;
      })
    );
  }
  state.queue.forEach((episode, index) => {
    const row = list.children[index];
    row.children[0].textContent = episode.title;
    row.children[1].textContent = `@${episode.ownerName}`;
    if (index === state.index) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  });
};
const showCurrent = () => {
  // Only the list itself scrolls.
  const row = list.children[player.state.index] as HTMLElement | undefined;
  if (!row || !list.clientHeight) return;
  const top = row.offsetTop - list.offsetTop;
  const hidden =
    top < list.scrollTop ||
    top + row.offsetHeight > list.scrollTop + list.clientHeight;
  if (hidden) list.scrollTop = Math.max(0, top - 4);
};
const emptyText = (state: PlayerState) => {
  if (state.loading) return 'Loading episodes…';
  return 'No episodes to show';
};
const draw = (state: PlayerState) => {
  const episode = state.queue[state.index];
  if (state.time !== drawn.time || state.duration !== drawn.duration) {
    // Nobody sees the progress of a hidden widget.
    if (visible && !seeking) {
      seek.max = String(Math.floor(state.duration));
      seek.value = String(Math.floor(state.time));
      seek.disabled = !state.duration;
      seek.setAttribute(
        'aria-valuetext',
        `${clock(state.time)} of ${clock(state.duration)}`
      );
      setText('.time', clock(state.time));
      setText('.length', clock(state.duration));
    }
  }
  setText('.title', episode?.title ?? emptyText(state));
  setText('.artist', episode ? `@${episode.ownerName}` : '');
  setText(
    '.status',
    state.error ||
      (state.loading && episode ? 'Loading episodes…' : '') ||
      state.status ||
      (!state.playing && state.time > 0
        ? `Continues at ${clock(state.time)}`
        : '')
  );
  find('.status').classList.toggle('error', Boolean(state.error));
  if (state.playing !== drawn.playing) {
    playButton.innerHTML = state.playing ? PAUSE : PLAY;
    playButton.setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
  }
  playButton.classList.toggle(
    'busy',
    state.playing && !state.sounding && !state.error
  );
  if (state.volume !== drawn.volume) volume.value = String(state.volume);
  for (const button of sourceButtons)
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.source === (state.loading ?? state.source))
    );
  if (episode !== drawnEpisode) {
    if (
      (episode && episodeKey(episode)) !==
      (drawnEpisode && episodeKey(drawnEpisode))
    )
      void drawCover(episode);
    drawnEpisode = episode;
    drawMediaKeys(episode);
  }
  if (state.queue !== drawn.queue || state.index !== drawn.index)
    drawList(state);
  const id = episode && episodeKey(episode);
  if (id !== shownId) {
    shownId = id;
    showCurrent();
  }
  if (state.queue !== drawn.queue && !state.loading) loadedAt = Date.now();
  drawn = state;
  if (!state.loading) saveWidget(state);
};
const drawMediaKeys = (episode?: PodcastEpisode) => {
  if (!('mediaSession' in navigator) || typeof MediaMetadata !== 'function')
    return;
  navigator.mediaSession.metadata = episode
    ? new MediaMetadata({
        title: episode.title,
        artist: `@${episode.ownerName}`,
      })
    : null;
};

/* ---------- Player ---------- */
const saved = readSaved();
const player = new WidgetPlayer(
  new Audio(),
  {
    load: loadSource,
    claim: claimPlayback,
    resolve: async (episode, signal, progress) => {
      await waitForQdnMedia(episode.audio, {
        signal,
        version: episode.updatedAt,
        onProgress: (value) => progress(value.message),
      });
      return getAudioResourceUrl(episode);
    },
    forget: (episode) => forgetMediaReady(episode.audio, episode.updatedAt),
    readPosition,
    savePosition,
  },
  draw,
  saved
);
onPlaybackClaimed(() => {
  if (player.state.playing) player.pause();
});
// The widget can be closed at any moment; the place in the episode stays.
addEventListener('pagehide', () => player.keepPosition());

const ask = (request: Record<string, unknown>) => {
  // Some hosts never answer these; nothing here waits for them.
  void requestQortal(request).catch(() => undefined);
};
const openApp = () => {
  const episode = player.episode;
  ask({
    action: 'OPEN_NEW_TAB',
    qortalLink: `qortal://APP/Q-Podcasts${
      episode ? `/e/${encodeURIComponent(episodeKey(episode))}` : ''
    }`,
    navigateIfAlreadyOpen: true,
  });
};
find('.cover').setAttribute('aria-label', 'Open this episode in Q-Podcasts');
find('.cover').onclick = openApp;
find('.open').onclick = openApp;
playButton.onclick = () => player.toggle();
find('.next').onclick = () => player.step(1);
find('.previous').onclick = () => player.step(-1);
find('.back').onclick = () => player.jump(-BACK_SECONDS);
find('.ahead').onclick = () => player.jump(AHEAD_SECONDS);
seek.oninput = () => {
  seeking = true;
  setText('.time', clock(Number(seek.value)));
};
seek.onchange = () => {
  seeking = false;
  player.seek(Number(seek.value));
};
volume.oninput = () => player.setVolume(Number(volume.value));
for (const button of sourceButtons)
  button.onclick = () => {
    const source = button.dataset.source as Source;
    void player.select(source);
  };
if ('mediaSession' in navigator)
  for (const [action, run] of [
    ['play', () => player.play()],
    ['pause', () => player.pause()],
    ['nexttrack', () => player.step(1)],
    ['previoustrack', () => player.step(-1)],
    ['seekbackward', () => player.jump(-BACK_SECONDS)],
    ['seekforward', () => player.jump(AHEAD_SECONDS)],
  ] as const)
    try {
      navigator.mediaSession.setActionHandler(action, run);
    } catch {
      /* This browser does not know the key. */
    }

/* ---------- Hub and GO ---------- */
const setTheme = (theme: unknown) => {
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
};
setTheme(params.get('theme'));
const fromHost = (event: MessageEvent) => {
  // Native Hub passes its messages on in the widget's own window.
  if (event.source === window && event.origin === location.origin)
    return event.data.requestedHandler === 'UI';
  // GO shows the widget in a frame that may be more than one level deep.
  for (let w: Window = window; w !== w.parent; w = w.parent)
    if (event.source === w.parent) return true;
  return false;
};
const refreshOld = () => {
  if (visible && Date.now() - loadedAt > REFRESH_AFTER_MS)
    if (player.state.source === 'latest') void player.refresh();
};
addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object' || !fromHost(event)) return;
  const { action, theme, payload } = event.data;
  if (action === 'THEME_CHANGED') setTheme(theme);
  if (action === 'GO_WIDGET_VISIBILITY') {
    // The episode goes on when the user leaves Home; only drawing stops.
    visible = Boolean(payload?.visible);
    document.documentElement.classList.toggle('hidden', !visible);
    drawn = { ...drawn, time: undefined };
    draw(player.state);
    refreshOld();
  }
});
addEventListener('resize', showCurrent);
setInterval(refreshOld, REFRESH_AFTER_MS);

draw(player.state);
void player.select(player.state.source);
if (params.get('goWidget') === '1')
  ask({ action: 'GO_WIDGET_SET_SIZE', width: 'full', height: 248 });
