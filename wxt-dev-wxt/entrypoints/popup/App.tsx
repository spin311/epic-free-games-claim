import './App.css';
import {useEffect} from "react";
import {markBadgeSeen} from "@/entrypoints/utils/runResult.ts";
import {useStorage, useStorageValue} from "@/entrypoints/hooks/useStorage.ts";
import GamesList from "@/entrypoints/components/GamesList.tsx";
import {ActiveTabs} from "@/entrypoints/enums/activeTabs.ts";
import Settings from "@/entrypoints/components/Settings.tsx";
import ClaimedList from "@/entrypoints/components/ClaimedList.tsx";
import Footer from "@/entrypoints/components/Footer.tsx";
import PopupHeader from "@/entrypoints/components/PopupHeader.tsx";
import ReviewPrompt from "@/entrypoints/components/ReviewPrompt.tsx";
import SponsorMilestonePrompt from "@/entrypoints/components/SponsorMilestonePrompt.tsx";
import WelcomeCard from "@/entrypoints/components/WelcomeCard.tsx";
import WhatsNewCard from "@/entrypoints/components/WhatsNewCard.tsx";
import SiteAccessNotice from "@/entrypoints/components/SiteAccessNotice.tsx";
import SignInNotice from "@/entrypoints/components/SignInNotice.tsx";
import PendingRedemptions from "@/entrypoints/components/PendingRedemptions.tsx";
import {hidesDonateButton} from "@/entrypoints/utils/sponsorPrompt.ts";
import {usePromptChoice} from "@/entrypoints/hooks/usePromptChoice.ts";
import {useCurrentGames} from "@/entrypoints/hooks/useCurrentGames.ts";
import {useNewGames} from "@/entrypoints/hooks/useNewGames.ts";
import {usePreloadImages} from "@/entrypoints/hooks/usePreloadImages.ts";
import {cardImageUrl} from "@/entrypoints/utils/cardImage.ts";
import {readVisiblePlatforms, VISIBLE_PLATFORMS_KEY} from "@/entrypoints/utils/platformFilter.ts";
import {useHiddenGames} from "@/entrypoints/hooks/useHiddenGames.ts";
import {shownInFreeGames} from "@/entrypoints/utils/hiddenGames.ts";
import {isSafari} from "@/entrypoints/utils/safari.ts";
import {t, tPlural} from "@/entrypoints/utils/i18n.ts";

function App() {
    const [activeTab, setActiveTab] = useStorage<ActiveTabs>("activeTab", ActiveTabs.MAIN);
    const {choice, claimedCount, answered} = usePromptChoice();
    // Read here for both tabs: what's new is decided once, as the popup opens.
    const freeGames = useCurrentGames();
    const visiblePlatforms = readVisiblePlatforms(useStorageValue<unknown>(VISIBLE_PLATFORMS_KEY));
    // Counts what the Free Games list shows, after its chips.
    const {hidden} = useHiddenGames();
    const newGames = useNewGames(shownInFreeGames(freeGames, visiblePlatforms, hidden));
    usePreloadImages(freeGames.map((game) => cardImageUrl(game.img)));
    // On the Settings tab, how many games wait on the other one.
    const tabNewCount = activeTab === ActiveTabs.MAIN ? newGames.count : 0;

    // In an effect, not the render body, so a throw can't take the whole popup down.
    useEffect(() => {
        markBadgeSeen().catch((e: unknown) => console.error("Clearing the badge failed:", e));
    }, []);

    // Picks up sign-ins GOG, IndieGala and Prime Gaming can't report from their
    // own pages. Nothing listens during tests or an extension reload.
    useEffect(() => {
        browser.runtime.sendMessage({target: "background", action: "recheckLogins"}).catch(() => {});
    }, []);

    return (
        <div className="App">
            {/* One card and one Donate at a time: no button beside another ask or before the
                choice is read. Above the tabs, so a card shows on either tab. */}
            <PopupHeader isReady={choice !== undefined} showSponsor={!hidesDonateButton(choice, claimedCount)}
                         onOpenClaimed={() => setActiveTab(ActiveTabs.CLAIMED)}/>
            {choice === 'welcome' && <WelcomeCard onAnswered={answered}/>}
            {choice === 'whatsNew' && <WhatsNewCard claimedCount={claimedCount} onAnswered={answered}/>}
            {choice === 'review' && <ReviewPrompt claimedCount={claimedCount} onAnswered={answered}/>}
            {choice === 'sponsor' && <SponsorMilestonePrompt claimedCount={claimedCount} onAnswered={answered}/>}
            {isSafari() && <SiteAccessNotice/>}
            <SignInNotice/>
            <PendingRedemptions/>
            <nav className="tabs" aria-label={t("tabsLabel")}>
                <button type="button" onClick={() => setActiveTab(ActiveTabs.MAIN)}
                        className={activeTab === ActiveTabs.MAIN ? 'active' : ''}
                        aria-current={activeTab === ActiveTabs.MAIN ? 'page' : undefined}>{t("settingsTab")}
                </button>
                <button type="button" onClick={() => setActiveTab(ActiveTabs.FREE_GAMES)}
                        className={activeTab === ActiveTabs.FREE_GAMES ? 'active' : ''}
                        aria-current={activeTab === ActiveTabs.FREE_GAMES ? 'page' : undefined}
                        aria-label={tabNewCount > 0 ? `${t("freeGamesTab")}, ${tPlural("newGamesCount", tabNewCount)}` : undefined}>
                    {t("freeGamesTab")}
                    {tabNewCount > 0 && <span className="tab-count">{tabNewCount}</span>}
                </button>
                <button type="button" onClick={() => setActiveTab(ActiveTabs.CLAIMED)}
                        className={activeTab === ActiveTabs.CLAIMED ? 'active' : ''}
                        aria-current={activeTab === ActiveTabs.CLAIMED ? 'page' : undefined}>{t("claimedTab")}
                </button>
            </nav>
            {activeTab === ActiveTabs.MAIN && <Settings newGamesCount={newGames.count}/>}
            {activeTab === ActiveTabs.FREE_GAMES && <GamesList freeGames={freeGames} newGames={newGames}/>}
            {activeTab === ActiveTabs.CLAIMED && <ClaimedList/>}
            <Footer/>
        </div>
    );
}

export default App;
