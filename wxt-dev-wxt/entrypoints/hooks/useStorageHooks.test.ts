import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { storage } from '#imports';
import { useStorage, useStorageValue } from './useStorage';
import { useNextCheck } from './useNextCheck';

// React warns about updates outside act() unless it knows this is a test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'local:claimFrequency';

let root: Root | null = null;

function renderHook<R>(hook: () => R): { current: R } {
  const result = {} as { current: R };
  function Probe() {
    result.current = hook();
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root!.render(createElement(Probe)));
  return result;
}

function holdFirstRead() {
  let finish: (value: unknown) => void = () => {};
  const read = new Promise((resolve) => { finish = resolve; });
  vi.spyOn(storage, 'getItem').mockReturnValueOnce(read as never);
  return (value: unknown) => act(async () => { finish(value); await read; });
}

// Lets pending reads and storage notifications reach the component.
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.restoreAllMocks();
});

describe('useStorage', () => {
  it('shows what is stored, and the default when nothing is', async () => {
    await storage.setItem(KEY, 'hourly');
    const stored = renderHook(() => useStorage('claimFrequency', 'daily'));
    await settle();
    expect(stored.current[0]).toBe('hourly');

    act(() => root!.unmount());
    const empty = renderHook(() => useStorage('showFutureGames', true));
    await settle();
    expect(empty.current[0]).toBe(true);
  });

  // Writing back what it read could put an older value over one written
  // meanwhile (an IndieGala wheel prize, say).
  it('writes nothing just by reading', async () => {
    await storage.setItem(KEY, 'hourly');
    const write = vi.spyOn(storage, 'setItem');

    renderHook(() => useStorage('claimFrequency', 'daily'));
    await settle();

    expect(write).not.toHaveBeenCalled();
    expect(await storage.getItem('local:showFutureGames')).toBeNull();
  });

  it('stores what the setter is given', async () => {
    const result = renderHook(() => useStorage('claimFrequency', 'daily'));
    await settle();

    act(() => result.current[1]('hourly'));
    await settle();

    expect(result.current[0]).toBe('hourly');
    expect(await storage.getItem(KEY)).toBe('hourly');
  });

  it('gives an update function the latest value', async () => {
    await storage.setItem('local:count', 1);
    const result = renderHook(() => useStorage('count', 0));
    await settle();

    act(() => {
      result.current[1]((n) => n + 1);
      result.current[1]((n) => n + 1);
    });
    await settle();

    expect(result.current[0]).toBe(3);
    expect(await storage.getItem('local:count')).toBe(3);
  });

  it('keeps a click made before its first read finished', async () => {
    await storage.setItem(KEY, 'hourly');
    const finishRead = holdFirstRead();
    const result = renderHook(() => useStorage('claimFrequency', 'daily'));

    act(() => result.current[1]('every_6_hours'));
    await finishRead('hourly');
    await settle();

    expect(result.current[0]).toBe('every_6_hours');
    expect(await storage.getItem(KEY)).toBe('every_6_hours');
  });

  it('keeps a newer value written elsewhere before its first read finished', async () => {
    const finishRead = holdFirstRead();
    const result = renderHook(() => useStorage('claimFrequency', 'daily'));

    await act(async () => { await storage.setItem(KEY, 'every_12_hours'); });
    await settle();
    await finishRead('hourly');
    await settle();

    expect(result.current[0]).toBe('every_12_hours');
    expect(await storage.getItem(KEY)).toBe('every_12_hours');
  });

  // A browser reports each of the popup's own writes back in its own task; a late report of an
  // older write must not undo what was typed after it.
  it("doesn't put back an older value of its own when its write is reported late", async () => {
    const reports: ((value: unknown) => void)[] = [];
    vi.spyOn(storage, 'watch').mockImplementation(((_key: string, report: (value: unknown) => void) => {
      reports.push(report);
      return () => {};
    }) as never);
    const result = renderHook(() => useStorage('legacyEmail', ''));
    await settle();

    act(() => result.current[1]('a'));
    act(() => result.current[1]('ab'));
    act(() => reports[0]('a'));
    expect(result.current[0]).toBe('ab');

    act(() => reports[0]('ab'));
    act(() => reports[0]('someone@else'));
    expect(result.current[0]).toBe('someone@else');
  });

  it('follows a change made elsewhere while the popup is open', async () => {
    const result = renderHook(() => useStorage('claimFrequency', 'daily'));
    await settle();

    await act(async () => { await storage.setItem(KEY, 'hourly'); });
    await settle();

    expect(result.current[0]).toBe('hourly');
  });
});

describe('useStorageValue', () => {
  it('shows what is stored and follows changes', async () => {
    await storage.setItem(KEY, 'hourly');
    const result = renderHook(() => useStorageValue<string>('claimFrequency'));
    await settle();
    expect(result.current).toBe('hourly');

    await act(async () => { await storage.setItem(KEY, 'daily'); });
    await settle();
    expect(result.current).toBe('daily');
  });

  it('keeps a change seen before its first read finished', async () => {
    const finishRead = holdFirstRead();
    const result = renderHook(() => useStorageValue<string>('claimFrequency'));

    await act(async () => { await storage.setItem(KEY, 'every_12_hours'); });
    await settle();
    await finishRead('hourly');
    await settle();

    expect(result.current).toBe('every_12_hours');
  });
});

describe('useNextCheck', () => {
  const now = new Date('2026-12-19T12:00:00Z');

  it('shows the next time from the alarms', async () => {
    const at = now.getTime() + 20 * 60_000;
    await storage.setItem('local:lastOpened', new Date(now.getTime() - 60_000).toISOString());
    await fakeBrowser.alarms.create('epicUnlock', { when: at });
    const result = renderHook(() => useNextCheck(now));
    await settle();

    expect(result.current).toEqual({ kind: 'at', at: new Date(at) });
  });

  it('falls back to the last check alone when the alarms cannot be read', async () => {
    await storage.setItem('local:lastOpened', new Date(now.getTime() - 60_000).toISOString());
    await fakeBrowser.alarms.create('epicUnlock', { when: now.getTime() + 20 * 60_000 });
    const realGetAll = fakeBrowser.alarms.getAll.bind(fakeBrowser.alarms);
    let isFailing = false;
    vi.spyOn(fakeBrowser.alarms, 'getAll').mockImplementation(() => (isFailing ? Promise.reject(new Error('no alarms')) : realGetAll()));
    const result = renderHook(() => useNextCheck(now));
    await settle();
    expect(result.current).not.toBeNull();

    isFailing = true;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1100)); });

    expect(result.current).toBeNull();
  });
});
