// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { enabledStores, resolveEpicExtras, resolvePlatformToggles, signedOutStores, togglesEnabledWith } from './platformToggles';
import { Platforms } from '../enums/platforms';
import { AccessGroup } from './optionalAccess';

describe('resolvePlatformToggles', () => {
  // A fresh install has written none of these keys, and the fetchers' own `= true` defaults don't fire
  // for a raw `null`. GOG is opt-in, so granting gog.com for GOG-linked Prime offers doesn't switch it on.
  it('treats Steam and Epic as enabled by default (unset) but Fab, GOG, IndieGala and Prime Gaming as disabled', () => {
    expect(resolvePlatformToggles({})).toEqual({
      claimSteam: true,
      claimEpic: true,
      claimFab: false,
      claimGog: false,
      claimIndieGala: false,
      claimPrimeGaming: false,
      claimMeta: false,
    });
  });

  it('respects an explicit false for Steam and Epic', () => {
    const result = resolvePlatformToggles({ steamCheck: false, epicCheck: false });
    expect(result.claimSteam).toBe(false);
    expect(result.claimEpic).toBe(false);
  });

  it('respects an explicit true for GOG, IndieGala and Prime Gaming', () => {
    const result = resolvePlatformToggles({ gogCheck: true, indieGalaCheck: true, primeGamingCheck: true });
    expect(result.claimGog).toBe(true);
    expect(result.claimIndieGala).toBe(true);
    expect(result.claimPrimeGaming).toBe(true);
  });

  it('respects an explicit false for IndieGala and Prime Gaming', () => {
    const result = resolvePlatformToggles({ indieGalaCheck: false, primeGamingCheck: false });
    expect(result.claimIndieGala).toBe(false);
    expect(result.claimPrimeGaming).toBe(false);
  });
});

describe('resolveEpicExtras', () => {
  const bothGroups = new Set<AccessGroup>(['epicStore', 'epicMobile']);

  // Chrome counts store.epicgames.com as granted through epic.content.ts's
  // match, so the sales search runs there from the start.
  it('searches sales by default (unset) but checks a mobile platform only once switched on', () => {
    expect(resolveEpicExtras({}, true, bothGroups)).toEqual({ searchSales: true, mobilePlatforms: [] });
    expect(resolveEpicExtras({ epicAndroidCheck: true, epicIosCheck: true }, true, bothGroups))
        .toEqual({ searchSales: true, mobilePlatforms: ['android', 'ios'] });
  });

  // Most people own only one kind of phone.
  it('checks only the mobile platform switched on', () => {
    expect(resolveEpicExtras({ epicAndroidCheck: true }, true, bothGroups).mobilePlatforms).toEqual(['android']);
    expect(resolveEpicExtras({ epicIosCheck: true, epicAndroidCheck: false }, true, bothGroups).mobilePlatforms).toEqual(['ios']);
  });

  it('respects the sales switch turned off', () => {
    expect(resolveEpicExtras({ epicSalesCheck: false }, true, bothGroups).searchSales).toBe(false);
  });

  // Firefox: store.epicgames.com starts ungranted, whatever the switch says.
  it('needs each one\'s site access, not just its switch', () => {
    const none = new Set<AccessGroup>();
    expect(resolveEpicExtras({ epicSalesCheck: true, epicAndroidCheck: true, epicIosCheck: true }, true, none))
        .toEqual({ searchSales: false, mobilePlatforms: [] });
  });

  it('runs neither while Epic itself is off', () => {
    expect(resolveEpicExtras({ epicSalesCheck: true, epicAndroidCheck: true, epicIosCheck: true }, false, bothGroups))
        .toEqual({ searchSales: false, mobilePlatforms: [] });
  });
});

describe('enabledStores', () => {
  const all = new Set<AccessGroup>(['gog', 'indieGala', 'primeGaming']);

  it('has Steam and Epic on a fresh install', () => {
    expect(enabledStores({}, new Set())).toEqual([Platforms.Steam, Platforms.Epic]);
  });

  it('needs a store\'s site access as well as its switch', () => {
    const flags = { gogCheck: true, indieGalaCheck: true, primeGamingCheck: true };

    expect(enabledStores(flags, new Set<AccessGroup>(['indieGala']))).toEqual([Platforms.Steam, Platforms.Epic, Platforms.IndieGala]);
    expect(enabledStores(flags, all)).toEqual([
      Platforms.Steam, Platforms.Epic, Platforms.GOG, Platforms.IndieGala, Platforms.PrimeGaming,
    ]);
  });

  it('leaves out a store switched off', () => {
    expect(enabledStores({ steamCheck: false, epicCheck: false }, all)).toEqual([]);
  });

  // Fab sits under Epic Games in Settings, whose sub-switches show only while Epic is on.
  it('counts Fab only with Epic on, its switch on and fab.com granted', () => {
    const granted = new Set<AccessGroup>(['fab']);
    expect(enabledStores({ fabCheck: true }, granted)).toContain(Platforms.Fab);
    expect(enabledStores({ fabCheck: true, epicCheck: false }, granted)).not.toContain(Platforms.Fab);
    expect(enabledStores({ fabCheck: true }, new Set())).not.toContain(Platforms.Fab);
    expect(enabledStores({}, granted)).not.toContain(Platforms.Fab);
  });
});

describe('signedOutStores', () => {
  it('lists the enabled stores recorded signed out', () => {
    const states = { [Platforms.Steam]: false, [Platforms.Epic]: true, [Platforms.GOG]: false };

    expect(signedOutStores([Platforms.Steam, Platforms.Epic], states)).toEqual([Platforms.Steam]);
  });

  it('does not count a store with no answer yet', () => {
    expect(signedOutStores([Platforms.Epic], { [Platforms.Epic]: null })).toEqual([]);
  });
});

describe('togglesEnabledWith', () => {
  const granted = new Set<AccessGroup>(['gog', 'primeGaming', 'indieGala']);

  it("turns IndieGala's wheel on with IndieGala", () => {
    expect(togglesEnabledWith('indieGalaCheck', {}, granted)).toEqual(['indieGalaWheelCheck']);
  });

  // Epic is on by default; GOG only once switched on with its site access.
  it("picks Prime Gaming's Epic and GOG offers for the stores that are on", () => {
    expect(togglesEnabledWith('primeGamingCheck', {}, granted)).toEqual(['primeGamingClaimEpic']);
    expect(togglesEnabledWith('primeGamingCheck', { gogCheck: true }, granted)).toEqual(['primeGamingClaimEpic', 'primeGamingClaimGog']);
    expect(togglesEnabledWith('primeGamingCheck', { epicCheck: false, gogCheck: true }, new Set<AccessGroup>(['primeGaming']))).toEqual([]);
  });

  it('turns nothing else on with other toggles', () => {
    expect(togglesEnabledWith('gogCheck', { epicCheck: true }, granted)).toEqual([]);
  });
});
