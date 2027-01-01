// The app and its Home widget are separate pages with separate players. The one
// that starts playing tells the others, so that two episodes never play at once.
const CHANNEL = 'qpodcasts-playback';
const self = Math.random().toString(36).slice(2);
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null | undefined;

const open = () => {
  if (channel !== undefined) return channel;
  try {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event) => {
      const from = event.data?.playing;
      if (typeof from === 'string' && from !== self)
        listeners.forEach((listener) => listener());
    };
  } catch {
    channel = null;
  }
  return channel;
};
export const claimPlayback = () => open()?.postMessage({ playing: self });
export const onPlaybackClaimed = (listener: () => void) => {
  open();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
