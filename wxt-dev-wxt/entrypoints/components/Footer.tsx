import {t} from "@/entrypoints/utils/i18n.ts";
import {openProblemReport} from "@/entrypoints/utils/problemReport.ts";
import {withSiteLanguage} from "@/entrypoints/utils/siteLanguage.ts";

// No Donate here: the header's Donate button is always on screen.
function Footer() {
    return (
        <footer className="app-footer">
            <a href="https://github.com/spin311/epic-free-games-claim" target="_blank" rel="noopener noreferrer">GitHub</a>
            <button type="button" className="link-button" onClick={() => void openProblemReport()}>
                {t("reportProblemFooter")}
            </button>
            <a href={withSiteLanguage("https://svitspindler.com/contact")} target="_blank" rel="noopener noreferrer">{t("footerContact")}</a>
        </footer>
    );
}

export default Footer;
