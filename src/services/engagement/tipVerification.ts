import { mapConcurrent } from '../qortal/mapConcurrent';
import { requestQortal } from '../qortal/qortalClient';

/** What a listener's own feedback record says; anybody can write any number. */
export interface TipClaim {
  key: string;
  userName: string;
  episodeId: string;
  /** Old records do not name the publisher of the episode. */
  ownerName?: string;
  tipCount: number;
  tipTotal: number;
  updatedAt: number;
}
/** What the blockchain confirms of it. */
export interface VerifiedTip {
  count: number;
  total: number;
}
export interface Payment {
  amount: number;
  timestamp: number;
}

const UNIT = 1e8;
// A record is written after the payment; clocks may differ a little.
const CLOCK_SLACK_MS = 10 * 60_000;
const MAX_STEPS = 20_000;
const MAX_CANDIDATES = 200;
const CACHE_MS = 10 * 60_000;
const units = (amount: number) => Math.round(amount * UNIT);

/** Exactly `count` payments that add up to `total`, newest first. */
const findExact = (payments: Payment[], count: number, total: number) => {
  let steps = 0;
  const picked: Payment[] = [];
  const search = (from: number, left: number, rest: number): boolean => {
    if (left === 0) return rest === 0;
    for (let i = from; i <= payments.length - left; i++) {
      if (++steps > MAX_STEPS) return false;
      const amount = units(payments[i].amount);
      if (amount > rest) continue;
      picked.push(payments[i]);
      if (search(i + 1, left - 1, rest - amount)) return true;
      picked.pop();
    }
    return false;
  };
  return search(0, count, total) ? picked : null;
};

/**
 * Matches the claims of one sender about one receiver with the payments between
 * them. Every payment counts once. A payment does not name its episode, so this
 * proves that the money was sent, not which episode it was meant for.
 */
export const matchTips = (
  claims: TipClaim[],
  payments: Payment[]
): Map<string, VerifiedTip> => {
  const free = [...payments].sort((a, b) => b.timestamp - a.timestamp);
  const result = new Map<string, VerifiedTip>();
  for (const claim of [...claims].sort((a, b) => a.updatedAt - b.updatedAt)) {
    const candidates = free
      .filter((item) => item.timestamp <= claim.updatedAt + CLOCK_SLACK_MS)
      .slice(0, MAX_CANDIDATES);
    let used =
      claim.tipCount <= candidates.length
        ? findExact(candidates, claim.tipCount, units(claim.tipTotal))
        : null;
    if (!used) {
      // Part of the claim can still be true.
      used = [];
      let rest = units(claim.tipTotal);
      for (const item of candidates) {
        if (used.length >= claim.tipCount) break;
        if (units(item.amount) > rest) continue;
        rest -= units(item.amount);
        used.push(item);
      }
    }
    for (const item of used) free.splice(free.indexOf(item), 1);
    result.set(claim.key, {
      count: used.length,
      total: used.reduce((sum, item) => sum + units(item.amount), 0) / UNIT,
    });
  }
  return result;
};

const ownerOf = async (name: string) => {
  const data = await requestQortal<{ owner?: unknown }>(
    { action: 'GET_NAME_DATA', name },
    { priority: 'background', cacheMs: CACHE_MS }
  );
  if (typeof data?.owner !== 'string' || !data.owner)
    throw new Error('The owner of a name could not be read.');
  return data.owner;
};
const publisherOf = async (episodeId: string) => {
  const found = await requestQortal<{ name?: unknown; identifier?: unknown }[]>(
    {
      action: 'SEARCH_QDN_RESOURCES',
      service: 'PODCAST',
      identifier: `qpodcasts-episode-${episodeId}-meta`,
      mode: 'ALL',
      limit: 5,
    },
    { priority: 'background', cacheMs: CACHE_MS }
  );
  const names = (Array.isArray(found) ? found : [])
    .filter(
      (item) => item?.identifier === `qpodcasts-episode-${episodeId}-meta`
    )
    .map((item) => item.name);
  if (names.length !== 1 || typeof names[0] !== 'string')
    throw new Error('The publisher of an episode could not be found.');
  return names[0];
};
type Transaction = {
  creatorAddress?: unknown;
  recipient?: unknown;
  amount?: unknown;
  timestamp?: unknown;
};
const paymentsFrom = async (sender: string) => {
  const found = await requestQortal<Transaction[]>(
    {
      action: 'SEARCH_TRANSACTIONS',
      txType: ['PAYMENT'],
      address: sender,
      confirmationStatus: 'BOTH',
      limit: 0,
    },
    { priority: 'background' }
  );
  if (!Array.isArray(found))
    throw new Error('Payments could not be read from the node.');
  return found.filter((item) => item?.creatorAddress === sender);
};

/** Claims whose names or payments cannot be read are left out and counted. */
export const verifyTips = async (claims: TipClaim[]) => {
  const verified = new Map<string, VerifiedTip & { ownerName: string }>();
  const publishers = new Map<string, string>();
  const accept = (key: string, tip: VerifiedTip) =>
    verified.set(key, { ...tip, ownerName: publishers.get(key)! });
  let failed = 0;
  const bySender = new Map<string, { claim: TipClaim; recipient: string }[]>();
  await mapConcurrent(claims, 2, async (claim) => {
    try {
      const publisher = claim.ownerName ?? (await publisherOf(claim.episodeId));
      publishers.set(claim.key, publisher);
      const sender = await ownerOf(claim.userName);
      const recipient = await ownerOf(publisher);
      // Money sent to oneself is not a tip.
      if (sender === recipient) accept(claim.key, { count: 0, total: 0 });
      else
        bySender.set(sender, [
          ...(bySender.get(sender) ?? []),
          { claim, recipient },
        ]);
    } catch {
      failed++;
    }
  });
  await mapConcurrent([...bySender], 2, async ([sender, items]) => {
    try {
      const payments = await paymentsFrom(sender);
      for (const recipient of new Set(items.map((item) => item.recipient))) {
        const matched = matchTips(
          items
            .filter((item) => item.recipient === recipient)
            .map((item) => item.claim),
          payments
            .filter((item) => item.recipient === recipient)
            .map((item) => ({
              amount: Number(item.amount),
              timestamp: Number(item.timestamp),
            }))
            .filter((item) => item.amount > 0 && item.timestamp > 0)
        );
        matched.forEach((value, key) => accept(key, value));
      }
    } catch {
      failed += items.length;
    }
  });
  return { verified, failed };
};
