import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {act, createElement} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {fakeBrowser} from 'wxt/testing';
import {browser} from 'wxt/browser';
import GamesList from './GamesList';
import GameCard from './GameCard';
import {Platforms} from '@/entrypoints/enums/platforms';
import type {FreeGame} from '@/entrypoints/types/freeGame';
import {t} from '@/entrypoints/utils/i18n';

const game: FreeGame = {title: 'Example game', platform: Platforms.Epic,
    link: 'https://store.epicgames.com/en-US/p/example-game', img: ''};
const key = 'epic:p/example-game';

describe('skip and restore controls', () => {
    let root: Root;
    let container: HTMLDivElement;
    beforeEach(() => {
        fakeBrowser.reset();
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        container = document.createElement('div');
        document.body.append(container);
        root = createRoot(container);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });
    it('sends one identity to skip or restore and follows the background record live', async () => {
        await fakeBrowser.storage.local.set({epicGames: [game]});
        const send = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
        await act(async () => root.render(createElement(GamesList)));
        await act(async () => (container.querySelector('.game-skip') as HTMLButtonElement).click());
        expect(send).toHaveBeenLastCalledWith({target: 'background', action: 'setGameSkipped', data: {key, skipped: true}});
        await act(async () => {await fakeBrowser.storage.local.set({skippedGames: {[key]: '2026-12-01T00:00:00Z'}});});
        expect(container.querySelector('.game-skip')?.getAttribute('aria-pressed')).toBe('true');
        await act(async () => (container.querySelector('.game-skip') as HTMLButtonElement).click());
        expect(send).toHaveBeenLastCalledWith({target: 'background', action: 'setGameSkipped', data: {key, skipped: false}});
    });
    it('keeps batch restore reachable when no current game is listed', async () => {
        await fakeBrowser.storage.local.set({skippedGames: {[key]: '2026-12-01T00:00:00Z'}});
        const send = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
        await act(async () => root.render(createElement(GamesList)));
        const restore = [...container.querySelectorAll('button')].find(button => button.textContent === t('gamesRestoreSkipped'));
        expect(restore).toBeDefined();
        await act(async () => restore!.click());
        expect(send).toHaveBeenLastCalledWith({target: 'background', action: 'clearSkippedGames'});
        expect(container.querySelectorAll('.game-card')).toHaveLength(0);
    });
    it('does not offer Skip for owned, upcoming or shared-hub cards', async () => {
        for (const listed of [{...game, claimed: true}, {...game, future: true},
            {...game, link: 'https://store.epicgames.com/en-US/free-games'}]) {
            await act(async () => root.render(createElement(GameCard, {game: listed, onToggleSkip: vi.fn()})));
            expect(container.querySelector('.game-skip')).toBeNull();
        }
    });
    it('uses a separate button so Skip does not click the product link', async () => {
        const toggle = vi.fn();
        await act(async () => root.render(createElement(GameCard, {game, onToggleSkip: toggle})));
        const linkClick = vi.fn((event: Event) => event.preventDefault());
        container.querySelector('a')!.addEventListener('click', linkClick);
        await act(async () => (container.querySelector('.game-skip') as HTMLButtonElement).click());
        expect(toggle).toHaveBeenCalledWith(game);
        expect(linkClick).not.toHaveBeenCalled();
    });
});
