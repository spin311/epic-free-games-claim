// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { getStorageItem } from '@/entrypoints/hooks/useStorage';
import { saveReviewAnswer } from './reviewPrompt';
import { WHATS_NEW_VERSION } from './whatsNew';
import {
  choosePrompt,
  saveSponsorAnswer,
  sponsorAndOpen,
  SPONSOR_MILESTONE_URL,
  SPONSOR_PROMPT_MIN_CLAIMED,
  PROMPT_IGNORED_AFTER_MS,
  REVIEW_PROMPT_SHOWN_MS,
  SPONSOR_PROMPT_REPEAT_CLAIMED,
  SPONSOR_PROMPT_REPEAT_MS,
  SPONSOR_PROMPT_THANKS_MS,
  dateOldSponsorAnswer,
  SPONSOR_PROMPT_SHOWN_MS,
  SPONSOR_PROMPT_REVIEW_GAP_MS,
  WHATS_NEW_DONATE_URL,
  WHATS_NEW_SHOWN_KEY,
  hidesDonateButton,
  notePromptShown,
  type PromptState,
} from './sponsorPrompt';

const NOW = 1_800_000_000_000;
const chromeEnv = { isFirefox: false, extensionId: 'mndghaafpgiinfecbbbcppppiblmjepk' };
const unknownEnv = { isFirefox: false, extensionId: 'devbuilddevbuilddevbuilddevbuild' };

const state = (over: Partial<PromptState> = {}): PromptState => ({
  claimedCount: 25,
  reviewAnswer: 'dismissed',
  reviewAnsweredAt: NOW - SPONSOR_PROMPT_REVIEW_GAP_MS,
  sponsorAnswer: null,
  sponsorAnsweredAt: undefined,
  sponsorClaimed: undefined,
  firstShown: undefined,
  whatsNewSeen: WHATS_NEW_VERSION,
  welcomePending: undefined,
  now: NOW,
  env: chromeEnv,
  ...over,
});

describe('choosePrompt', () => {
  it('shows the welcome card first while welcomePending', () => {
    expect(choosePrompt(state({ welcomePending: true }))).toBe('welcome');
    expect(choosePrompt(state({ welcomePending: true, whatsNewSeen: undefined }))).toBe('welcome');
    expect(choosePrompt(state({ welcomePending: true, claimedCount: SPONSOR_PROMPT_MIN_CLAIMED }))).toBe('welcome');
  });

  it('never shows the welcome card without welcomePending', () => {
    for (const welcomePending of [undefined, false, 'true']) {
      expect(choosePrompt(state({ welcomePending }))).not.toBe('welcome');
    }
  });

  it('shows the sponsor card at the threshold once the review gap has passed', () => {
    expect(choosePrompt(state({ claimedCount: SPONSOR_PROMPT_MIN_CLAIMED }))).toBe('sponsor');
  });

  it('stays hidden below the threshold', () => {
    expect(choosePrompt(state({ claimedCount: SPONSOR_PROMPT_MIN_CLAIMED - 1 }))).toBeNull();
  });

  it('waits until 7 days after the review answer', () => {
    expect(choosePrompt(state({ reviewAnsweredAt: NOW - SPONSOR_PROMPT_REVIEW_GAP_MS + 1 }))).toBeNull();
    expect(choosePrompt(state({ reviewAnsweredAt: NOW - 1000 }))).toBeNull();
  });

  it('treats a review answered before timestamps were recorded as old enough', () => {
    expect(choosePrompt(state({ reviewAnsweredAt: undefined }))).toBe('sponsor');
  });

  it('shows no sponsor card while the review is unanswered on a build that has one', () => {
    expect(choosePrompt(state({ reviewAnswer: null, reviewAnsweredAt: undefined, claimedCount: 5 }))).toBe('review');
  });

  it('never shows both: an unanswered review wins even far past the sponsor threshold', () => {
    expect(choosePrompt(state({ reviewAnswer: null, reviewAnsweredAt: undefined, claimedCount: 500 }))).toBe('review');
  });

  describe('a review card nobody answers', () => {
    const ignored = { reviewAnswer: null, reviewAnsweredAt: undefined };
    const shown = (ago: number) => ({ review: NOW - ago });

    it('keeps its place for the first days', () => {
      expect(choosePrompt(state({ ...ignored, firstShown: shown(PROMPT_IGNORED_AFTER_MS - 1) }))).toBe('review');
    });

    it('makes way for the donation card after them', () => {
      expect(choosePrompt(state({ ...ignored, firstShown: shown(PROMPT_IGNORED_AFTER_MS) }))).toBe('sponsor');
    });

    it('stays while too few games are claimed for the donation card', () => {
      expect(choosePrompt(state({ ...ignored, claimedCount: 5, firstShown: shown(PROMPT_IGNORED_AFTER_MS) }))).toBe('review');
    });

    it('comes back 7 days after the donation card was answered', () => {
      const answered = { ...ignored, sponsorAnswer: 'dismissed', firstShown: shown(REVIEW_PROMPT_SHOWN_MS / 2) };
      expect(choosePrompt(state({ ...answered, sponsorAnsweredAt: NOW - SPONSOR_PROMPT_REVIEW_GAP_MS + 1 }))).toBeNull();
      expect(choosePrompt(state({ ...answered, sponsorAnsweredAt: NOW - SPONSOR_PROMPT_REVIEW_GAP_MS }))).toBe('review');
    });

    it('stops for good a month after it first showed', () => {
      const few = { ...ignored, claimedCount: 5 };
      expect(choosePrompt(state({ ...few, firstShown: shown(REVIEW_PROMPT_SHOWN_MS - 1) }))).toBe('review');
      expect(choosePrompt(state({ ...few, firstShown: shown(REVIEW_PROMPT_SHOWN_MS) }))).toBeNull();
      expect(choosePrompt(state({ ...ignored, firstShown: shown(REVIEW_PROMPT_SHOWN_MS) }))).toBe('sponsor');
    });

    it('counts as not shown yet when the stored time is unusable', () => {
      for (const firstShown of [null, 'x', [], { review: 'x' }, { review: NOW + 1 }, { review: NaN }]) {
        expect(choosePrompt(state({ ...ignored, firstShown }))).toBe('review');
      }
    });
  });

  it('lets no answer from a clock that was ahead hold a card back', () => {
    expect(choosePrompt(state({ reviewAnsweredAt: NOW + 1 }))).toBe('sponsor');
    expect(choosePrompt(state({ reviewAnswer: null, claimedCount: 5, sponsorAnsweredAt: NOW + 1 }))).toBe('review');
  });

  it('skips the review gap when the build has no review card (unknown id)', () => {
    expect(choosePrompt(state({ env: unknownEnv, reviewAnswer: null, reviewAnsweredAt: undefined }))).toBe('sponsor');
    expect(choosePrompt(state({ env: unknownEnv, reviewAnswer: null, claimedCount: SPONSOR_PROMPT_MIN_CLAIMED - 1 }))).toBeNull();
  });

  describe('asking again', () => {
    const asked = (over: Partial<PromptState>) => state({ claimedCount: 40, sponsorClaimed: 40 - SPONSOR_PROMPT_REPEAT_CLAIMED, ...over });

    it('waits 4 months after Not now and 6 after Donate', () => {
      for (const [sponsorAnswer, wait] of [['dismissed', SPONSOR_PROMPT_REPEAT_MS], ['clicked', SPONSOR_PROMPT_THANKS_MS]] as const) {
        expect(choosePrompt(asked({ sponsorAnswer, sponsorAnsweredAt: NOW - wait + 1 }))).toBeNull();
        expect(choosePrompt(asked({ sponsorAnswer, sponsorAnsweredAt: NOW - wait }))).toBe('sponsor');
      }
    });

    it('waits for enough newly claimed games too', () => {
      const answered = { sponsorAnswer: 'dismissed', sponsorAnsweredAt: NOW - 2 * SPONSOR_PROMPT_REPEAT_MS };
      expect(choosePrompt(asked({ ...answered, claimedCount: 39 }))).toBeNull();
      expect(choosePrompt(asked(answered))).toBe('sponsor');
    });

    it('goes away by itself when nobody answers it, and waits as after Not now', () => {
      const shownFor = (ms: number) => choosePrompt(asked({ firstShown: { sponsor: NOW - ms } }));
      expect(shownFor(SPONSOR_PROMPT_SHOWN_MS)).toBeNull();
      expect(shownFor(SPONSOR_PROMPT_REPEAT_MS - 1)).toBeNull();
      expect(shownFor(SPONSOR_PROMPT_REPEAT_MS)).toBe('sponsor');
    });

    it('stays its two weeks once shown, without new claims and whatever was answered the time before', () => {
      const showing = { sponsorClaimed: 40, firstShown: { sponsor: NOW - SPONSOR_PROMPT_SHOWN_MS + 1 } };
      expect(choosePrompt(asked(showing))).toBe('sponsor');
      const before = { sponsorAnswer: 'clicked', sponsorAnsweredAt: NOW - SPONSOR_PROMPT_THANKS_MS };
      expect(choosePrompt(asked({ ...showing, ...before }))).toBe('sponsor');
      expect(choosePrompt(asked({ ...showing, ...before, sponsorAnsweredAt: NOW }))).toBeNull();
    });
  });

  it('stays hidden after an answer without a time, until it gets one', () => {
    expect(choosePrompt(state({ sponsorAnswer: 'clicked' }))).toBeNull();
    expect(choosePrompt(state({ sponsorAnswer: 'dismissed' }))).toBeNull();
  });

  it("shows what's new first to a user who updated, ahead of an unanswered review", () => {
    expect(choosePrompt(state({ whatsNewSeen: null, reviewAnswer: null, reviewAnsweredAt: undefined, claimedCount: 5 })))
      .toBe('whatsNew');
  });

  it("shows what's new ahead of a sponsor card that is due", () => {
    expect(choosePrompt(state({ whatsNewSeen: undefined }))).toBe('whatsNew');
  });

  it("stops showing what's new once it has gone unanswered for days", () => {
    const shownAt = (ago: number) => ({ [WHATS_NEW_SHOWN_KEY]: NOW - ago });
    expect(choosePrompt(state({ whatsNewSeen: null, firstShown: shownAt(PROMPT_IGNORED_AFTER_MS - 1) }))).toBe('whatsNew');
    expect(choosePrompt(state({ whatsNewSeen: null, firstShown: shownAt(PROMPT_IGNORED_AFTER_MS) }))).toBe('sponsor');
  });

  it("shows a later release's notes even when the last ones went unanswered", () => {
    expect(choosePrompt(state({ whatsNewSeen: null, firstShown: { 'whatsNew@3.9': 0 } }))).toBe('whatsNew');
  });

  it("shows what's new to a user who has claimed nothing yet", () => {
    expect(choosePrompt(state({ whatsNewSeen: null, claimedCount: 0 }))).toBe('whatsNew');
  });

  it("shows what's new again when a later release brings new notes", () => {
    expect(choosePrompt(state({ whatsNewSeen: '3.9' }))).toBe('whatsNew');
  });

  it('applies on Firefox the same way as Chrome', () => {
    const firefox = { isFirefox: true, extensionId: '{116f2aed-395e-42cd-8bf1-1b221519911d}' };
    expect(choosePrompt(state({ env: firefox }))).toBe('sponsor');
  });
});

describe('hidesDonateButton', () => {
  it("hides the header's button beside another ask, a new user's welcome, and before the choice is read", () => {
    for (const choice of ['review', 'sponsor', 'welcome', undefined] as const) expect(hidesDonateButton(choice, 0)).toBe(true);
  });

  it('keeps it with no card', () => {
    expect(hidesDonateButton(null, 500)).toBe(false);
  });

  it("leaves one Donate beside What's new: the card's own from 10 claimed games, the header's before", () => {
    expect(hidesDonateButton('whatsNew', SPONSOR_PROMPT_MIN_CLAIMED)).toBe(true);
    expect(hidesDonateButton('whatsNew', SPONSOR_PROMPT_MIN_CLAIMED - 1)).toBe(false);
  });
});

describe('notePromptShown', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('stores when a card first showed and keeps that time on later openings', async () => {
    await notePromptShown('review', undefined, 12, NOW);
    const first = await getStorageItem('promptFirstShown');
    await notePromptShown('review', first, 12, NOW + 1000);
    await notePromptShown('whatsNew', first, 12, NOW + 2000);

    expect(await getStorageItem('promptFirstShown')).toEqual({ review: NOW, [WHATS_NEW_SHOWN_KEY]: NOW + 2000 });
  });

  it('replaces an unusable time', async () => {
    await notePromptShown('review', { review: NOW + 5000 }, 12, NOW);
    expect(await getStorageItem('promptFirstShown')).toEqual({ review: NOW });
  });

  it('stores the claimed count with the donation card, and starts it over when it shows again', async () => {
    await notePromptShown('sponsor', { sponsor: NOW - SPONSOR_PROMPT_SHOWN_MS + 1 }, 50, NOW);
    expect(await getStorageItem('promptFirstShown')).toBeNull();
    await notePromptShown('sponsor', { sponsor: NOW - SPONSOR_PROMPT_REPEAT_MS }, 50, NOW);
    expect(await getStorageItem('promptFirstShown')).toEqual({ sponsor: NOW });
    expect(await getStorageItem('sponsorPromptClaimed')).toBe(50);
  });

  it('stores nothing for the other cards', async () => {
    for (const choice of ['welcome', null] as const) await notePromptShown(choice, undefined, 12, NOW);
    expect(await getStorageItem('promptFirstShown')).toBeNull();
  });
});

describe('dateOldSponsorAnswer', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('dates an answer stored without a time, so its wait starts now', async () => {
    await dateOldSponsorAnswer('dismissed', undefined, 80, NOW);
    expect(await getStorageItem('sponsorPromptAnsweredAt')).toBe(NOW);
    expect(await getStorageItem('sponsorPromptClaimed')).toBe(80);
  });

  it('dates an answer from a clock that was ahead', async () => {
    await dateOldSponsorAnswer('dismissed', NOW + 1, 80, NOW);
    expect(await getStorageItem('sponsorPromptAnsweredAt')).toBe(NOW);
  });

  it('leaves a dated answer and no answer alone', async () => {
    await dateOldSponsorAnswer('dismissed', NOW - 1, 80, NOW);
    await dateOldSponsorAnswer(undefined, undefined, 80, NOW);
    expect(await getStorageItem('sponsorPromptAnsweredAt')).toBeNull();
  });
});

describe('sponsor persistence', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('has stored "clicked" by the time the sponsor tab opens', async () => {
    let storedWhenOpened: unknown = 'never opened';
    let openedUrl = '';

    await sponsorAndOpen(12, async (url) => {
      openedUrl = url;
      storedWhenOpened = await getStorageItem('sponsorPrompt');
    });

    expect(storedWhenOpened).toBe('clicked');
    expect(openedUrl).toBe(SPONSOR_MILESTONE_URL);
  });

  it('stores when the card was answered', async () => {
    await saveSponsorAnswer('dismissed', 12, NOW);

    expect(await getStorageItem('sponsorPrompt')).toBe('dismissed');
    expect(await getStorageItem('sponsorPromptAnsweredAt')).toBe(NOW);
    expect(await getStorageItem('sponsorPromptClaimed')).toBe(12);
  });

  it("opens the donate page in the popup's language when it has a translation", async () => {
    const englishGetMessage = fakeBrowser.i18n.getMessage;
    const getMessage = vi.spyOn(fakeBrowser.i18n, 'getMessage').mockImplementation(((name: string, substitutions?: string | string[]) =>
      name === 'catalogLocale' ? 'es_419' : englishGetMessage(name, substitutions)) as typeof englishGetMessage);
    let openedUrl = '';

    try {
      await sponsorAndOpen(12, async (url) => {
        openedUrl = url;
      });
    } finally {
      getMessage.mockRestore();
    }

    expect(openedUrl).toBe('https://svitspindler.com/donate?src=epic-free-games-claim-milestone&lang=es-419#how-to-donate');
  });

  it('sends the milestone card to the ways to donate, tagged with its place', () => {
    expect(SPONSOR_MILESTONE_URL).toBe('https://svitspindler.com/donate?src=epic-free-games-claim-milestone#how-to-donate');
  });

  it("sends What's new to the same place under its own tag", () => {
    expect(WHATS_NEW_DONATE_URL).toBe('https://svitspindler.com/donate?src=epic-free-games-claim-whats-new#how-to-donate');
  });

  it('records when the review prompt was answered', async () => {
    await saveReviewAnswer('rated', NOW);

    expect(await getStorageItem('reviewPrompt')).toBe('rated');
    expect(await getStorageItem('reviewPromptAnsweredAt')).toBe(NOW);
  });
});
