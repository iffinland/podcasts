import type { PodcastEpisode } from '../src/types/podcast';
import type { Source } from './sources';

/** The parts of HTMLAudioElement that the player uses. */
export type Sound = Pick<
  HTMLAudioElement,
  | 'src'
  | 'currentTime'
  | 'duration'
  | 'volume'
  | 'paused'
  | 'play'
  | 'pause'
  | 'addEventListener'
  | 'removeAttribute'
>;
export interface PlayerServices {
  load(source: Source): Promise<PodcastEpisode[]>;
  /** Waits until the node has the file, then gives its address. */
  resolve(
    episode: PodcastEpisode,
    signal: AbortSignal,
    progress: (message: string) => void
  ): Promise<string>;
  forget(episode: PodcastEpisode): void;
  /** Called when sound starts, to pause the app and other widgets. */
  claim(): void;
  readPosition(episode: PodcastEpisode): number;
  savePosition(episode: PodcastEpisode, seconds: number): void;
}
export interface PlayerState {
  source: Source;
  loading: Source | null;
  queue: PodcastEpisode[];
  index: number;
  /** The user wants to listen; `sounding` tells that it can be heard. */
  playing: boolean;
  sounding: boolean;
  status: string;
  error: string;
  time: number;
  duration: number;
  volume: number;
}
export const episodeKey = (episode: PodcastEpisode) =>
  `${episode.ownerName}::${episode.episodeId}`;
const text = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;
// Near the end there is nothing left to continue.
const END_SECONDS = 20;
const SAVE_EVERY_SECONDS = 5;

export class WidgetPlayer {
  state: PlayerState;
  private loadRun = 0;
  private abort: AbortController | null = null;
  /** The episode whose file the sound element holds. */
  private opened: PodcastEpisode | null = null;
  private startAt = 0;
  private savedAt = 0;

  constructor(
    private sound: Sound,
    private services: PlayerServices,
    private changed: (state: PlayerState) => void,
    saved: Partial<Pick<PlayerState, 'source' | 'queue' | 'volume'>> = {}
  ) {
    this.state = {
      source: 'latest',
      loading: null,
      queue: [],
      index: 0,
      playing: false,
      sounding: false,
      status: '',
      error: '',
      time: 0,
      duration: 0,
      volume: 1,
      ...saved,
    };
    this.showPosition();
    sound.volume = this.state.volume;
    const on = (name: string, run: () => void) =>
      sound.addEventListener(name, () => {
        if (this.opened) run();
      });
    on('loadedmetadata', () => {
      if (this.startAt > 0 && this.startAt < sound.duration - END_SECONDS)
        sound.currentTime = this.startAt;
      this.startAt = 0;
      this.set({
        duration: Number.isFinite(sound.duration) ? sound.duration : 0,
      });
    });
    on('timeupdate', () => {
      if (this.startAt) return;
      this.set({ time: sound.currentTime });
      if (Math.abs(sound.currentTime - this.savedAt) >= SAVE_EVERY_SECONDS)
        this.keepPosition();
    });
    on('playing', () =>
      this.set({ playing: true, sounding: true, status: '', error: '' })
    );
    on('waiting', () =>
      this.set({ sounding: false, status: 'Buffering audio…' })
    );
    // The browser pauses too, for a call or a headset that is pulled out.
    on('pause', () => {
      this.keepPosition();
      if (this.state.playing && this.state.sounding)
        this.set({ playing: false, sounding: false, status: '' });
    });
    on('error', () => {
      const episode = this.opened!;
      this.services.forget(episode);
      this.close();
      this.fail('Audio is not available yet. Press Play to try again.');
    });
    on('ended', () => {
      this.services.savePosition(this.opened!, 0);
      const { queue, index } = this.state;
      this.close(false);
      if (index + 1 < queue.length) {
        this.set({ index: index + 1 });
        this.open();
      } else {
        this.showPosition();
        this.set({ playing: false });
      }
    });
  }
  get episode(): PodcastEpisode | undefined {
    return this.state.queue[this.state.index];
  }
  private set(changes: Partial<PlayerState>) {
    this.state = { ...this.state, ...changes };
    this.changed(this.state);
  }
  private fail(error: string) {
    this.set({ playing: false, sounding: false, status: '', error });
  }
  /** Where the next Play begins; drawn before anything is loaded. */
  private showPosition() {
    const episode = this.episode;
    this.state = {
      ...this.state,
      time: episode ? this.services.readPosition(episode) : 0,
      duration: 0,
    };
  }
  keepPosition() {
    if (!this.opened || this.startAt) return;
    this.savedAt = this.sound.currentTime;
    this.services.savePosition(
      this.opened,
      this.sound.duration - this.savedAt < END_SECONDS ? 0 : this.savedAt
    );
  }

  /**
   * An episode that is open stays, also when the new list does not have it. One
   * that was begun earlier stays while it is in the list.
   */
  async select(source: Source, play = false) {
    const run = ++this.loadRun;
    this.set({ loading: source, error: '' });
    let queue: PodcastEpisode[];
    try {
      queue = await this.services.load(source);
    } catch (error) {
      if (run === this.loadRun)
        this.set({
          loading: null,
          error: text(error, 'Episodes could not be loaded. Please retry.'),
        });
      return;
    }
    if (run !== this.loadRun) return;
    const current = this.episode;
    const keep =
      current &&
      !play &&
      (this.opened || (source === this.state.source && this.state.time > 0));
    if (keep) {
      const at = queue.findIndex(
        (item) => episodeKey(item) === episodeKey(current)
      );
      if (this.opened || at >= 0) {
        const list =
          at < 0
            ? [current, ...queue]
            : queue.map((item, i) => (i === at ? current : item));
        this.set({
          source,
          loading: null,
          queue: list,
          index: Math.max(0, at),
        });
        return;
      }
    }
    this.close();
    this.state = { ...this.state, source, loading: null, queue, index: 0 };
    this.showPosition();
    this.set({ playing: play && queue.length > 0 });
    if (this.state.playing) this.open();
  }
  async refresh() {
    if (!this.state.loading) await this.select(this.state.source);
  }

  play() {
    if (!this.episode) return void this.select(this.state.source, true);
    this.set({ playing: true, error: '' });
    if (this.opened && !this.abort) this.start();
    else if (!this.abort) this.open();
  }
  pause() {
    this.keepPosition();
    if (this.abort) this.close();
    this.sound.pause();
    this.set({ playing: false, sounding: false, status: '' });
  }
  toggle() {
    if (this.state.playing) this.pause();
    else this.play();
  }
  playAt(index: number) {
    if (!this.state.queue[index]) return;
    if (index === this.state.index && this.opened) return this.play();
    this.close();
    this.state = { ...this.state, index };
    this.showPosition();
    this.set({ playing: true, error: '' });
    this.open();
  }
  step(by: number) {
    const { queue, index, playing } = this.state;
    if (!queue.length) return;
    const next = (index + by + queue.length) % queue.length;
    if (playing) return this.playAt(next);
    this.close();
    this.state = { ...this.state, index: next };
    this.showPosition();
    this.set({ error: '' });
  }
  jump(seconds: number) {
    this.seek(this.state.time + seconds);
  }
  seek(seconds: number) {
    const episode = this.episode;
    if (!episode) return;
    const { duration } = this.state;
    const time = Math.max(0, duration ? Math.min(seconds, duration) : seconds);
    if (this.opened && duration) {
      this.sound.currentTime = time;
      this.set({ time });
      this.keepPosition();
      return;
    }
    // Nothing is loaded yet: Play will start from here.
    this.services.savePosition(episode, time);
    if (this.abort || this.opened) this.startAt = time;
    this.set({ time });
  }
  setVolume(volume: number) {
    this.sound.volume = volume;
    this.set({ volume });
  }

  private close(keep = true) {
    if (keep) this.keepPosition();
    this.abort?.abort();
    this.abort = null;
    this.startAt = 0;
    if (this.opened) {
      this.opened = null;
      this.sound.pause();
      this.sound.removeAttribute('src');
    }
    this.state = { ...this.state, sounding: false, status: '', duration: 0 };
  }
  private open() {
    const episode = this.episode;
    if (!episode) return;
    this.close();
    const abort = new AbortController();
    this.abort = abort;
    this.services.claim();
    this.startAt = this.services.readPosition(episode);
    this.set({ time: this.startAt, error: '', status: 'Looking for audio…' });
    this.services
      .resolve(episode, abort.signal, (status) => {
        if (this.abort === abort) this.set({ status });
      })
      .then((url) => {
        if (this.abort !== abort) return;
        this.abort = null;
        this.opened = episode;
        this.savedAt = this.startAt;
        this.sound.src = url;
        this.set({ status: 'Buffering audio…' });
        this.start();
      })
      .catch((error) => {
        if (this.abort !== abort) return;
        this.close();
        this.services.forget(episode);
        this.fail(text(error, 'Audio could not be loaded. Please retry.'));
      });
  }
  private start() {
    this.services.claim();
    const episode = this.opened;
    void this.sound.play().catch((error) => {
      // A pause or another episode ends this attempt; that is no error.
      if (this.opened !== episode || !this.state.playing) return;
      if (error?.name === 'AbortError') return;
      this.fail(
        error?.name === 'NotAllowedError'
          ? 'Audio is ready. Press Play to listen.'
          : 'Audio is not available yet. Press Play to try again.'
      );
    });
  }
}
