import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import EpisodeComposerModal from '../src/features/podcasts/components/EpisodeComposerModal';
import {
  IdentityProvider,
  useIdentity,
} from '../src/features/identity/context/IdentityContext';
import { buildHtmlAudioEmbedCode } from '../src/features/podcasts/utils/embedCode';
import { renderQortalLinkedText } from '../src/features/podcasts/utils/qortalDescription';
import {
  matchTips,
  verifyTips,
  type TipClaim,
} from '../src/services/engagement/tipVerification';
import { decodeFully } from '../src/services/qortal/links';
import { clearQortalCache } from '../src/services/qortal/qortalClient';
import {
  episodeKey,
  WidgetPlayer,
  type PlayerServices,
} from '../widget/player';
import { loadSource } from '../widget/sources';
import {
  readPosition,
  readSaved,
  savePosition,
  saveWidget,
} from '../widget/saved';

const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const episode = (id = 'one', ownerName = 'Tester', updatedAt = 1) => ({
  episodeId: id,
  ownerName,
  metadataIdentifier: `qpodcasts-episode-${id}-meta`,
  title: `Title ${id}`,
  description: 'Description',
  tags: ['a', 'b'],
  categories: [],
  createdAt: 1,
  updatedAt,
  audio: {
    service: 'AUDIO' as const,
    name: ownerName,
    identifier: `audio-${id}`,
    filename: 'x.mp3',
  },
  thumbnail: null,
});
const setBridge = (fn: (request: never) => unknown) => {
  clearQortalCache();
  Object.assign(globalThis, {
    qortalRequestWithTimeout: undefined,
    qortalRequest: fn,
  });
};
const mount = async (element: React.ReactElement) => {
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  await act(async () => {
    root.render(element);
    await pause(5);
  });
  return {
    node,
    root,
    close: async () => {
      await act(async () => root.unmount());
      node.remove();
    },
  };
};
const claim = (part: Partial<TipClaim>): TipClaim => ({
  key: 'k',
  userName: 'Fan',
  episodeId: 'e',
  ownerName: 'Host',
  tipCount: 1,
  tipTotal: 1,
  updatedAt: 1_000_000,
  ...part,
});

test('Hub Back to the first page is answered without a reload', async () => {
  setBridge(async ({ action }: { action: string }) =>
    action === 'GET_USER_ACCOUNT' ? { address: 'Qx', name: 'Tester' } : []
  );
  const answers: unknown[] = [];
  const original = window.postMessage;
  window.postMessage = ((message: unknown) => answers.push(message)) as never;
  const view = await mount(<App />);
  const go = (path: string) =>
    act(async () => {
      window.dispatchEvent(
        new window.MessageEvent('message', {
          data: { action: 'NAVIGATE_TO_PATH', path },
        })
      );
      await pause(20);
    });
  await go('/episodes');
  assert.equal(window.location.pathname, '/episodes');
  await go('');
  assert.equal(window.location.pathname, '/');
  assert.deepEqual(answers.slice(-1), [
    { action: 'NAVIGATION_SUCCESS', path: '' },
  ]);
  window.postMessage = original;
  await view.close();
});

test('a link to a name with a space opens decoded and never reaches the Core handler', async () => {
  const opened: { qortalLink?: string }[] = [];
  setBridge(async (request) => {
    opened.push(request);
    return true;
  });
  let reachedCore = false;
  const core = () => (reachedCore = true);
  document.addEventListener('click', core);
  const view = await mount(
    <p>{renderQortalLinkedText('See qortal://APP/My%20App/x, please')}</p>
  );
  const link = view.node.querySelector('a')!;
  assert.equal(link.textContent, 'qortal://APP/My%20App/x');
  await act(async () => link.click());
  assert.equal(opened[0].qortalLink, 'qortal://APP/My App/x');
  assert.equal(reachedCore, false);
  document.removeEventListener('click', core);
  await view.close();
});

test('shared episode keys open after one, two or no encodings', () => {
  const key = 'Name With Space::1-a';
  const once = encodeURIComponent(key);
  for (const value of [key, once, encodeURIComponent(once)])
    assert.equal(decodeFully(value), key);
  assert.equal(decodeFully('100% sure'), '100% sure');
});

test('embed code carries no node address', () => {
  const code = buildHtmlAudioEmbedCode(
    '/arbitrary/AUDIO/My Name/id?v=1',
    'T',
    'qortal://APP/Q-Podcasts/e/x'
  );
  assert.match(code, /src="\/arbitrary\/AUDIO\/My%20Name\/id\?v=1"/);
  assert.doesNotMatch(code, /localhost|https?:/);
});

test('the name chosen in Hub comes before the primary name', async () => {
  const Show = () => <b>{useIdentity().activeName}</b>;
  const run = async (name?: string) => {
    setBridge(async ({ action }: { action: string }) =>
      action === 'GET_USER_ACCOUNT'
        ? { address: 'Qx', publicKey: 'p', name }
        : action === 'GET_PRIMARY_NAME'
          ? 'Primary'
          : [{ name: 'Primary' }, { name: 'Chosen' }]
    );
    const view = await mount(
      <IdentityProvider>
        <Show />
      </IdentityProvider>
    );
    await act(async () => pause(10));
    const text = view.node.textContent;
    await view.close();
    return text;
  };
  assert.equal(await run('Chosen'), 'Chosen');
  assert.equal(await run(), 'Primary');
});

test('unfinished text survives a click beside the form and a closed tab', async () => {
  let closed = 0;
  const props = {
    isOpen: true,
    mode: 'create' as const,
    activeName: 'Tester',
    editingEpisode: null,
    isSaving: false,
    errorMessage: null,
    saveProgress: null,
    onClose: () => closed++,
    onCreate: async () => undefined,
    onEdit: async () => undefined,
  };
  const type = (node: HTMLElement, value: string) =>
    act(async () => {
      const input = node.querySelector<HTMLInputElement>('input[type=text]')!;
      Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )!.set!.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  const beside = (node: HTMLElement) =>
    act(async () =>
      node.querySelector<HTMLElement>('.episode-modal__backdrop')!.click()
    );
  let view = await mount(<EpisodeComposerModal {...props} />);
  await beside(view.node);
  assert.equal(closed, 1);
  await type(view.node, 'My long title');
  await beside(view.node);
  assert.equal(closed, 1);
  await view.close();

  view = await mount(<EpisodeComposerModal {...props} activeName="Other" />);
  assert.equal(view.node.querySelector('input')!.value, '');
  await view.close();

  view = await mount(<EpisodeComposerModal {...props} />);
  assert.equal(view.node.querySelector('input')!.value, 'My long title');
  const discard = [...view.node.querySelectorAll('button')].find(
    (item) => item.textContent === 'Discard this draft'
  )!;
  await act(async () => discard.click());
  assert.equal(view.node.querySelector('input')!.value, '');
  assert.equal(
    Object.keys(localStorage).some((key) => key.includes('composer-draft')),
    false
  );
  await view.close();
});

test('an edit that was sent leaves no draft, a failed one keeps it', async () => {
  const edited = episode();
  let fail = true;
  const sent: { title: string }[] = [];
  const view = await mount(
    <EpisodeComposerModal
      isOpen
      mode="edit"
      activeName="Tester"
      editingEpisode={edited}
      isSaving={false}
      errorMessage={null}
      saveProgress={null}
      onClose={() => undefined}
      onCreate={async () => undefined}
      onEdit={async (input) => {
        sent.push(input);
        if (fail) throw new Error('Declined');
      }}
    />
  );
  const input = view.node.querySelector('input')!;
  assert.equal(input.value, 'Title one');
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )!.set!.call(input, 'Better');
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  const drafts = () =>
    Object.keys(localStorage).filter((key) => key.includes('composer-draft'));
  const submit = () =>
    act(async () => {
      view.node
        .querySelector('form')!
        .dispatchEvent(
          new window.Event('submit', { bubbles: true, cancelable: true })
        );
      await pause(5);
    });
  await submit();
  assert.equal(drafts().length, 1);
  fail = false;
  await submit();
  assert.equal(drafts().length, 0);
  assert.deepEqual(
    sent.map((item) => item.title),
    ['Better', 'Better']
  );
  await view.close();
});

test('only tips with a payment count, and each payment counts once', () => {
  const pay = (amount: number, timestamp: number) => ({ amount, timestamp });
  const one = (claims: TipClaim[], payments: ReturnType<typeof pay>[]) =>
    Object.fromEntries(matchTips(claims, payments));
  // True claim.
  assert.deepEqual(one([claim({ tipTotal: 5 })], [pay(5, 900_000)]), {
    k: { count: 1, total: 5 },
  });
  // No payment, another amount, or a payment made later.
  for (const payments of [[], [pay(7, 900_000)], [pay(5, 9_000_000)]])
    assert.deepEqual(one([claim({ tipTotal: 5 })], payments), {
      k: { count: 0, total: 0 },
    });
  // One payment cannot prove two records.
  assert.deepEqual(
    one([claim({ key: 'a' }), claim({ key: 'b' })], [pay(1, 1)]),
    { a: { count: 1, total: 1 }, b: { count: 0, total: 0 } }
  );
  // Several tips in one record, beside an unrelated payment; exact decimals.
  assert.deepEqual(
    one(
      [claim({ tipCount: 2, tipTotal: 0.3 })],
      [pay(0.1, 1), pay(0.2, 2), pay(0.25, 3)]
    ),
    { k: { count: 2, total: 0.3 } }
  );
  // A true part of an exaggerated record.
  assert.deepEqual(
    one([claim({ tipCount: 1000, tipTotal: 9999 })], [pay(2, 1)]),
    { k: { count: 1, total: 2 } }
  );
});

test('tips to oneself are not counted and unreadable ones are reported', async () => {
  const searches: Record<string, unknown>[] = [];
  setBridge(async (request: Record<string, unknown>) => {
    if (request.action === 'GET_NAME_DATA') {
      if (request.name === 'Gone') throw new Error('name unknown');
      return { owner: request.name === 'Alias' ? 'QHost' : `Q${request.name}` };
    }
    if (request.action === 'SEARCH_QDN_RESOURCES')
      return request.identifier === 'qpodcasts-episode-old-meta'
        ? [{ name: 'Host', identifier: request.identifier }]
        : [];
    searches.push(request);
    return [
      // A payment the other way must not count.
      { creatorAddress: 'QHost', recipient: 'QFan', amount: '3', timestamp: 1 },
      {
        creatorAddress: 'QFan',
        recipient: 'QHost',
        amount: '2.00000000',
        timestamp: 1,
      },
      { creatorAddress: 'QFan', recipient: 'QHost', amount: '7', timestamp: 1 },
    ];
  });
  const { verified, failed } = await verifyTips([
    claim({ key: 'true', tipTotal: 2 }),
    claim({ key: 'false', tipTotal: 3 }),
    claim({ key: 'self', userName: 'Alias' }),
    claim({ key: 'gone', userName: 'Gone' }),
    claim({
      key: 'old',
      tipTotal: 7,
      episodeId: 'old',
      ownerName: undefined,
    }),
    claim({ key: 'lost', ownerName: undefined }),
  ]);
  assert.deepEqual(Object.fromEntries(verified), {
    self: { count: 0, total: 0, ownerName: 'Host' },
    true: { count: 1, total: 2, ownerName: 'Host' },
    false: { count: 0, total: 0, ownerName: 'Host' },
    old: { count: 1, total: 7, ownerName: 'Host' },
  });
  assert.equal(failed, 2);
  assert.equal(searches.length, 1);
  assert.deepEqual(searches[0].txType, ['PAYMENT']);
});

/* ---------- Home widget ---------- */
const sound = () => {
  const listeners = new Map<string, () => void>();
  return {
    src: '',
    currentTime: 0,
    duration: NaN,
    volume: 1,
    paused: true,
    blocked: false,
    async play() {
      if (this.blocked)
        throw Object.assign(new Error('x'), { name: 'NotAllowedError' });
      this.paused = false;
      this.emit('playing');
    },
    pause() {
      if (this.paused) return;
      this.paused = true;
      this.emit('pause');
    },
    removeAttribute() {
      this.src = '';
    },
    addEventListener(name: string, run: () => void) {
      listeners.set(name, run);
    },
    emit(name: string) {
      listeners.get(name)?.();
    },
    metadata(seconds: number) {
      this.duration = seconds;
      this.emit('loadedmetadata');
    },
    at(seconds: number) {
      this.currentTime = seconds;
      this.emit('timeupdate');
    },
  };
};
const widget = (over: Partial<PlayerServices> = {}, count = 3) => {
  const audio = sound();
  const positions = new Map<string, number>();
  let claims = 0;
  const list = Array.from({ length: count }, (_, i) => episode(`e${i}`));
  const player = new WidgetPlayer(
    audio as never,
    {
      load: async () => list,
      resolve: async (item) => `/audio/${item.episodeId}`,
      forget: () => undefined,
      claim: () => claims++,
      readPosition: (item) => positions.get(episodeKey(item)) ?? 0,
      savePosition: (item, seconds) => positions.set(episodeKey(item), seconds),
      ...over,
    },
    () => undefined
  );
  return { audio, positions, player, list, claims: () => claims };
};

test('widget loads no sound before Play and continues where the listener stopped', async () => {
  const { audio, positions, player, claims } = widget();
  positions.set('Tester::e0', 120);
  await player.select('latest');
  assert.equal(audio.src, '');
  assert.equal(claims(), 0);
  assert.equal(player.state.time, 120);
  player.play();
  await pause();
  assert.equal(audio.src, '/audio/e0');
  assert.ok(claims() > 0);
  // A first timeupdate at 0 must not wipe the saved place.
  audio.at(0);
  audio.metadata(3600);
  assert.equal(audio.currentTime, 120);
  audio.at(200);
  assert.equal(positions.get('Tester::e0'), 200);
  player.jump(30);
  assert.equal(audio.currentTime, 230);
  player.jump(-1000);
  assert.equal(audio.currentTime, 0);
  audio.at(77);
  player.pause();
  assert.equal(positions.get('Tester::e0'), 77);
  assert.equal(player.state.playing, false);
});

test('widget goes on to the next episode and starts a finished one from the beginning', async () => {
  const { audio, positions, player } = widget({}, 2);
  await player.select('latest', true);
  await pause();
  audio.metadata(100);
  audio.at(95);
  audio.emit('ended');
  await pause();
  assert.equal(positions.get('Tester::e0'), 0);
  assert.equal(audio.src, '/audio/e1');
  assert.equal(player.state.playing, true);
  audio.emit('ended');
  await pause();
  assert.equal(player.state.playing, false);
  assert.equal(player.state.index, 1);
});

test('widget drops a late address after Pause or another episode', async () => {
  const waiting = new Map<string, (url: string) => void>();
  const signals: AbortSignal[] = [];
  const { audio, player } = widget({
    resolve: (item, signal) => {
      signals.push(signal);
      return new Promise((resolve) => waiting.set(item.episodeId, resolve));
    },
  });
  await player.select('latest');
  player.play();
  player.playAt(1);
  assert.equal(signals[0].aborted, true);
  waiting.get('e0')!('/audio/e0');
  await pause();
  assert.equal(audio.src, '');
  waiting.get('e1')!('/audio/e1');
  await pause();
  assert.equal(audio.src, '/audio/e1');
  player.playAt(2);
  player.pause();
  waiting.get('e2')!('/audio/e2');
  await pause();
  assert.equal(audio.src, '');
  assert.equal(player.state.playing, false);
  // Play after that pause starts again.
  player.play();
  waiting.get('e2')!('/audio/e2');
  await pause();
  assert.equal(audio.src, '/audio/e2');
});

test('widget says when a tap is needed, and a failed download can be tried again', async () => {
  let fail = true;
  const { audio, player } = widget({
    resolve: async () => {
      if (fail) throw new Error('Not on this node yet.');
      return '/audio/e0';
    },
  });
  await player.select('latest');
  player.play();
  await pause();
  assert.equal(player.state.error, 'Not on this node yet.');
  assert.equal(player.state.playing, false);
  fail = false;
  audio.blocked = true;
  player.play();
  await pause();
  assert.match(player.state.error, /Press Play to listen/);
  audio.blocked = false;
  player.play();
  await pause();
  assert.equal(player.state.sounding, true);
  assert.equal(player.state.error, '');
});

test('a newer list does not interrupt the episode that plays', async () => {
  let list = [episode('e1'), episode('e0')];
  const { audio, player } = widget({ load: async () => list });
  await player.select('latest', true);
  await pause();
  list = [episode('new'), episode('e1'), episode('e0')];
  await player.refresh();
  assert.equal(player.state.index, 1);
  assert.equal(audio.paused, false);
  list = [episode('new')];
  await player.select('random');
  assert.deepEqual(
    player.state.queue.map((item) => item.episodeId),
    ['e1', 'new']
  );
  assert.equal(audio.src, '/audio/e1');
});

test('widget lists active episodes only, newest first, and saves its state', async () => {
  const items = Array.from({ length: 30 }, (_, i) => ({
    name: 'Tester',
    identifier: `qpodcasts-episode-w${i}-meta`,
    created: i + 1,
    updated: i + 1,
  }));
  setBridge(async (request: Record<string, unknown>) => {
    if (request.action === 'SEARCH_QDN_RESOURCES')
      return request.limit === 1 ? [items[29]] : items;
    const id = String(request.identifier).slice(18, -5);
    const { ownerName, metadataIdentifier, ...data } = episode(
      id,
      'Tester',
      Number(id.slice(1))
    );
    assert.ok(ownerName && metadataIdentifier);
    return { ...data, version: 1, status: id === 'w29' ? 'deleted' : 'active' };
  });
  const latest = await loadSource('latest');
  assert.equal(latest.length, 20);
  assert.deepEqual(
    latest.slice(0, 2).map((item) => item.episodeId),
    ['w28', 'w27']
  );
  assert.equal(new Set((await loadSource('random')).map(episodeKey)).size, 20);

  savePosition(latest[0], 61.7);
  assert.equal(readPosition(latest[0]), 61);
  savePosition(latest[0], 0);
  assert.equal(readPosition(latest[0]), 0);
  saveWidget({
    source: 'random',
    volume: 0.4,
    queue: latest,
    index: 2,
  } as never);
  const saved = readSaved();
  assert.equal(saved.source, 'random');
  assert.equal(saved.volume, 0.4);
  assert.equal(saved.queue![0].episodeId, 'w26');
  localStorage.setItem('qpodcasts-widget-v1', '{"queue":[{}],"volume":9}');
  assert.deepEqual(readSaved(), { queue: [] });
});
